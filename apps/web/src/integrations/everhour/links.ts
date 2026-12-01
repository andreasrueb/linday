import { dayOf, runningMs } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { run } from "@/data/rows";
import type { Bookings } from "./bookings";
import { type EverhourContext, origin, type Session } from "./context";
import type { EverhourTaskLink } from "./model";
import { type EverhourTaskRef, followedTaskId, isFollowedTask, keyOfTaskName, matchByKey } from "./plan";
import { BOOKINGS, LINKS, RUNS, SHARES } from "./store";

/*
 * Which Everhour task a linday task books to, and the linday task an Everhour
 * task books to: the user's choice, a Linear key, or a booked task made for
 * Everhour's time on work outside the list.
 */
export const makeLinks = (ctx: EverhourContext, bookings: Bookings) => {
  const { sql, api, commands, follower, zone, transactional, invalidate, store, requestSync, credentials } = ctx;

  const searchTasks = Effect.fn("EverhourSync.searchTasks")(function* (query: string) {
    const creds = yield* credentials;
    if (Option.isNone(creds) || query.trim() === "") return [];
    return yield* api.searchTasks(creds.value.key, query.trim());
  });

  const taskLink = Effect.fn("EverhourSync.taskLink")(function* (taskId: string) {
    return Option.map(
      yield* store.loadLink(taskId),
      ({ everhourTaskId, everhourTaskName, matchedBy }): EverhourTaskLink => ({
        everhourTaskId,
        everhourTaskName,
        matchedBy,
      }),
    );
  });

  /**
   * A skipped task is booked again: what it recorded while skipped counts
   * as booked, so that only later changes go to Everhour. Its changed days
   * (still marked, as every task's) take linday's share as booked, and so
   * does the part of a timer running on it, up to now.
   */
  const settleSkipped = Effect.fnUntraced(function* (taskId: string) {
    const link = yield* store.loadLink(taskId);
    if (Option.isNone(link) || link.value.matchedBy !== "skipped") return;
    yield* run(sql`
      UPDATE everhour_bookings
      SET booked_s = (SELECT COALESCE(SUM((e.duration_ms + 59999) / 60000), 0) * 60 FROM time_entries e
                      WHERE e.task_id = everhour_bookings.task_id AND e.day = everhour_bookings.day
                        AND e.source != 'integration'),
          state = 'synced', note = NULL, pending_delta_s = NULL, pending_since = NULL, version = version + 1
      WHERE task_id = ${taskId} AND state = 'dirty'`);
    const running = yield* store.loadRunning();
    if (Option.isSome(running) && running.value.id === taskId) {
      const sinceMs = running.value.runningSinceMs;
      const day = dayOf(sinceMs, zone);
      // Rounded up as the entry will be once the timer stops.
      const runningS = Math.ceil(runningMs(sinceMs, yield* Clock.currentTimeMillis, zone) / 60_000) * 60;
      const closedS = yield* bookings.localS(taskId, day);
      yield* run(sql`
        INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
        VALUES (${taskId}, ${day}, ${closedS + runningS}, 'synced', 1)
        ON CONFLICT (task_id, day) DO UPDATE SET booked_s = booked_s + ${runningS}, version = version + 1`);
    }
    yield* invalidate(BOOKINGS);
  });

  /**
   * A new choice for a task whose timer runs, before the link changes.
   * Everhour's timer stops on the task it runs on, which books what ran
   * there so far, and starts on the new one for the rest of the run (the
   * time before counts as linday's share, `earlySeconds`, which that
   * booking covers). Nothing booked moves. `next`: the Everhour task
   * chosen, `null` for never, `undefined` when the task is matched by its
   * key at the next sync. Returns whether a timer has to start or stop.
   */
  const followChoice = Effect.fnUntraced(function* (taskId: string, next: string | null | undefined) {
    const running = yield* store.loadRunning();
    if (Option.isNone(running) || running.value.id !== taskId) return false;
    const sinceMs = running.value.runningSinceMs;
    const current = (yield* store.loadRuns()).find(
      (runRow) =>
        runRow.taskId === taskId && runRow.startedAtMs === sinceMs && (runRow.phase === "wanted" || runRow.phase === "running"),
    );
    // Where Everhour's timer goes now: a start on its way goes to the task
    // linked when it is sent, or to the one its key finds.
    const before = Option.getOrNull(yield* store.loadLink(taskId));
    const goesTo =
      current === undefined ? null : current.phase === "running" ? current.everhourTaskId : (before?.everhourTaskId ?? undefined);
    if (next !== undefined && goesTo === next) return false;
    if (current !== undefined) {
      // A start on its way is stopped as soon as it is answered.
      yield* run(sql`
        UPDATE everhour_timer_runs SET phase = CASE phase WHEN 'running' THEN 'stopping' ELSE 'cancelled' END
        WHERE id = ${current.id}`);
    }
    if (next !== null) {
      yield* run(sql`
        INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase) VALUES (${taskId}, ${sinceMs}, 'wanted')`);
    }
    yield* invalidate(RUNS);
    return true;
  });

  /**
   * Before a task's Everhour task changes: the time it has booked without a
   * place yet (counted as booked at the first connection) is placed on the
   * Everhour task it books to until now, so taking it back later comes off
   * there, not off the new one.
   */
  const placeBookings = Effect.fnUntraced(function* (taskId: string) {
    yield* run(sql`
      INSERT INTO everhour_booking_shares (task_id, day, everhour_task_id, booked_s)
      SELECT b.task_id, b.day, l.everhour_task_id,
             b.booked_s - COALESCE((SELECT SUM(s.booked_s) FROM everhour_booking_shares s
                                    WHERE s.task_id = b.task_id AND s.day = b.day), 0)
      FROM everhour_bookings b JOIN everhour_task_links l ON l.task_id = b.task_id
      WHERE b.task_id = ${taskId} AND l.everhour_task_id IS NOT NULL
        AND b.booked_s > COALESCE((SELECT SUM(s.booked_s) FROM everhour_booking_shares s
                                   WHERE s.task_id = b.task_id AND s.day = b.day), 0)
      ON CONFLICT (task_id, day, everhour_task_id) DO UPDATE SET booked_s = booked_s + excluded.booked_s`);
    yield* invalidate(SHARES);
  });

  const chooseTask = Effect.fn("EverhourSync.chooseTask")(function* (taskId: string, task: EverhourTaskRef | null) {
    const followed = yield* Effect.gen(function* () {
      yield* placeBookings(taskId);
      if (task !== null) yield* settleSkipped(taskId);
      const followed = yield* followChoice(taskId, task?.id ?? null);
      yield* run(sql`
        INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
        VALUES (${taskId}, ${task?.id ?? null}, ${task?.name ?? null}, ${task === null ? "skipped" : "picked"})
        ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
          everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
      yield* invalidate(LINKS);
      return followed;
    }).pipe(transactional);
    if (followed) yield* requestSync;
  });

  const clearTask = Effect.fn("EverhourSync.clearTask")(function* (taskId: string) {
    const followed = yield* Effect.gen(function* () {
      yield* placeBookings(taskId);
      yield* settleSkipped(taskId);
      const followed = yield* followChoice(taskId, undefined);
      yield* run(sql`DELETE FROM everhour_task_links WHERE task_id = ${taskId}`);
      yield* invalidate(LINKS);
      return followed;
    }).pipe(transactional);
    if (followed) yield* requestSync;
  });

  /** Where the task's time goes; matches a Linear task by its key on first need. */
  const linkFor = Effect.fnUntraced(function* (session: Session, taskId: string) {
    const known = session.matches.get(taskId);
    if (known !== undefined) return known;
    const stored = yield* store.loadLink(taskId);
    let link: EverhourTaskLink | null = null;
    if (Option.isSome(stored)) {
      link = stored.value;
    } else {
      const linearKey = Option.flatMap(yield* store.loadLinearKey(taskId), (row) => Option.fromNullishOr(row.key));
      if (Option.isSome(linearKey)) {
        const match = matchByKey(linearKey.value, yield* api.searchTasks(session.key, linearKey.value));
        if (match._tag === "Found") {
          link = { everhourTaskId: match.task.id, everhourTaskName: match.task.name, matchedBy: "key" };
          yield* Effect.gen(function* () {
            yield* run(sql`
              INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
              VALUES (${taskId}, ${match.task.id}, ${match.task.name}, 'key')
              ON CONFLICT (task_id) DO NOTHING`);
            yield* invalidate(LINKS);
          }).pipe(transactional);
        }
      }
    }
    session.matches.set(taskId, link);
    return link;
  });

  /**
   * The one linday task an Everhour task books to: by its choice, or for a
   * Linear task without one, by the key at the end of the Everhour task's
   * name (then remembered). `null` when there is none, or several.
   */
  const lindayTaskFor = Effect.fnUntraced(function* (everhourTaskId: string, everhourTaskName: string | null) {
    const linked = yield* store.loadTasksOf(everhourTaskId);
    const key = everhourTaskName === null ? null : keyOfTaskName(everhourTaskName);
    const byKey = key === null ? [] : yield* store.loadTaskByKey(key);
    // A booked task gives way once Linear lists its issue: the Everhour task books to the listed task from now on.
    if (linked.length === 1 && isFollowedTask(linked[0]!.taskId) && byKey.length === 1 && everhourTaskName !== null) {
      const booked = linked[0]!.taskId;
      const listed = byKey[0]!.taskId;
      yield* Effect.gen(function* () {
        yield* run(sql`DELETE FROM everhour_task_links WHERE task_id = ${booked}`);
        yield* run(sql`
          INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
          VALUES (${listed}, ${everhourTaskId}, ${everhourTaskName}, 'key')`);
        yield* invalidate(LINKS);
      }).pipe(transactional);
      return listed;
    }
    if (linked.length > 0) return linked.length === 1 ? linked[0]!.taskId : null;
    if (byKey.length !== 1 || everhourTaskName === null) return null;
    const taskId = byKey[0]!.taskId;
    yield* Effect.gen(function* () {
      yield* run(sql`
        INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
        VALUES (${taskId}, ${everhourTaskId}, ${everhourTaskName}, 'key')
        ON CONFLICT (task_id) DO NOTHING`);
      yield* invalidate(LINKS);
    }).pipe(transactional);
    return taskId;
  });

  /**
   * Asks Linear for the issues of Everhour tasks with time that have no
   * linday task, or only one booked under Everhour's name.
   */
  const followKeys = Effect.fnUntraced(function* (
    records: ReadonlyArray<{ readonly taskId: string; readonly taskName: string | null; readonly seconds: number }>,
  ) {
    if (Option.isNone(follower)) return;
    const keys = new Set<string>();
    for (const record of records) {
      const key = record.seconds > 0 && record.taskName !== null ? keyOfTaskName(record.taskName) : null;
      if (key === null || keys.has(key)) continue;
      // linday has the issue already: the key matches it without asking.
      if ((yield* store.loadTaskByKey(key)).length > 0) continue;
      const linked = yield* store.loadTasksOf(record.taskId);
      if (linked.length === 0 || (linked.length === 1 && isFollowedTask(linked[0]!.taskId))) keys.add(key);
    }
    if (keys.size > 0) yield* follower.value.follow([...keys]);
  });

  /**
   * A booked task for time on an Everhour task the list holds none for (a
   * planning issue nobody is assigned to, an internal task): it shows on
   * the days with time only. `null` when the user unlinked it before.
   */
  const bookedTaskFor = Effect.fnUntraced(function* (everhourTaskId: string, everhourTaskName: string | null) {
    const taskId = followedTaskId(everhourTaskId);
    if (Option.isSome(yield* store.loadStatus(taskId))) return null;
    const name = everhourTaskName?.trim() || everhourTaskId;
    yield* Effect.gen(function* () {
      yield* commands.execute({ _tag: "CreateTask", id: taskId, title: name, presence: "booked" }, origin);
      yield* run(sql`
        INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
        VALUES (${taskId}, ${everhourTaskId}, ${name}, 'picked')
        ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
          everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
      yield* invalidate(LINKS);
    }).pipe(transactional);
    return taskId;
  });

  return {
    searchTasks,
    taskLink,
    chooseTask,
    clearTask,
    linkFor,
    lindayTaskFor,
    followKeys,
    bookedTaskFor,
  };
};

export type Links = ReturnType<typeof makeLinks>;
