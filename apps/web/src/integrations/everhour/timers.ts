import { dayOf } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { run } from "@/data/rows";
import type { Bookings } from "./bookings";
import { type EverhourContext, origin, type Session } from "./context";
import { isRefusal, type RunningTimer } from "./EverhourApi";
import type { Links } from "./links";
import {
  followedTaskId,
  isFollowedTask,
  lastHistoryId,
  PENDING_SLACK_MS,
  parseEverhourStamp,
  runEntries,
  unreadRunNote,
} from "./plan";
import { BOOKINGS, compareRunDay, LINKS, RUNS, type RunRow } from "./store";

/*
 * The timers: Everhour's follows linday's runs (`everhour_timer_runs`), and
 * linday's follows a timer started, switched or stopped in Everhour. What a
 * stopped run booked is read from its record's history.
 */
export const makeTimers = (ctx: EverhourContext, links: Links, bookings: Bookings) => {
  const { sql, api, commands, zone, transactional, invalidate, store, recordFor } = ctx;

  /**
   * A run whose Everhour timer has stopped: count what it booked, from the
   * record's history, and compare the day again. When Everhour stopped it
   * (`pauseLinday`), linday's timer stops too, at Everhour's stop time.
   */
  const settleRun = Effect.fnUntraced(function* (session: Session, runRow: RunRow, pauseLinday: boolean) {
    const day = runRow.day ?? "";
    const everhourTaskId = runRow.everhourTaskId ?? "";
    const startedAt = runRow.startedAt ?? "";
    const record = yield* recordFor(session, everhourTaskId, day);
    // A record without history: what the run booked cannot be told.
    const unread = Option.isSome(record) && record.value.history === null;
    const entries = Option.match(record, {
      onNone: () => [],
      onSome: (found) => runEntries(found.history ?? [], { afterId: runRow.historyAfter, startedAt }, session.userId),
    });
    const booked = entries.reduce((sum, entry) => sum + entry.time, 0);
    const now = yield* Clock.currentTimeMillis;
    const last = entries[entries.length - 1];
    const stoppedAtMs = last === undefined ? null : parseEverhourStamp(last.createdAt);
    yield* Effect.gen(function* () {
      yield* run(sql`DELETE FROM everhour_timer_runs WHERE id = ${runRow.id}`);
      yield* invalidate(RUNS);
      yield* bookings.addBooked(runRow.taskId, day, booked, everhourTaskId);
      if (unread) {
        // Noted as a lost change of unknown size, which no sync sends by itself.
        yield* run(sql`
          UPDATE everhour_bookings
          SET pending_delta_s = 0, pending_since = ${startedAt}, pending_task_id = ${everhourTaskId},
              pending_after = ${runRow.historyAfter}
          WHERE task_id = ${runRow.taskId} AND day = ${day}`);
        yield* bookings.askToCheck(runRow.taskId, day, unreadRunNote);
      }
      if (pauseLinday) {
        const running = yield* store.loadRunning();
        if (Option.isSome(running) && running.value.id === runRow.taskId && running.value.runningSinceMs === runRow.startedAtMs) {
          const atMs = stoppedAtMs === null ? now : Math.min(now, Math.max(runRow.startedAtMs, stoppedAtMs));
          yield* commands
            .execute({ _tag: "Pause", taskId: runRow.taskId, atMs }, origin)
            .pipe(Effect.catchTag("CommandRejected", () => Effect.void));
        }
      }
    }).pipe(transactional);
    return pauseLinday;
  });

  /**
   * Notes the newest history entry of a run's record while its timer is
   * still running (at the first check after it started, and before linday
   * stops it), so that what it books is told apart from what was there,
   * also a run its start replaced in the same second.
   */
  const markHistory = Effect.fnUntraced(function* (session: Session, runRow: RunRow) {
    if (runRow.historyAfter !== null || runRow.everhourTaskId === null || runRow.day === null) return runRow;
    const record = yield* recordFor(session, runRow.everhourTaskId, runRow.day);
    if (Option.isSome(record) && record.value.history === null) return runRow;
    const historyAfter = Option.match(record, { onNone: () => 0, onSome: (found) => lastHistoryId(found.history ?? []) });
    yield* run(sql`UPDATE everhour_timer_runs SET history_after = ${historyAfter} WHERE id = ${runRow.id}`).pipe(transactional);
    return { ...runRow, historyAfter };
  });

  const isRun = (timer: Option.Option<RunningTimer>, runRow: RunRow) =>
    Option.isSome(timer) && timer.value.taskId === runRow.everhourTaskId && timer.value.startedAt === runRow.startedAt;

  /** Stops the Everhour timer of a run, when it still runs, and counts what the run booked. */
  const stopRun = Effect.fnUntraced(function* (session: Session, runRow: RunRow) {
    const current = yield* api.currentTimer(session.key);
    if (isRun(current, runRow)) {
      const own = yield* markHistory(session, runRow);
      yield* api.stopTimer(session.key);
      yield* settleRun(session, own, false);
    } else {
      yield* settleRun(session, runRow, false);
    }
  });

  const dropRun = Effect.fnUntraced(function* (id: number) {
    yield* Effect.gen(function* () {
      yield* run(sql`DELETE FROM everhour_timer_runs WHERE id = ${id}`);
      yield* invalidate(RUNS);
    }).pipe(transactional);
  });

  /** Brings Everhour's timer in line with linday's runs, oldest first. Returns notices for the user. */
  const mirrorTimers = Effect.fnUntraced(function* (session: Session) {
    const notices: string[] = [];
    const runs = yield* store.loadRuns();
    const now = yield* Clock.currentTimeMillis;
    const today = dayOf(now, zone);
    for (const [index, runRow] of runs.entries()) {
      if (runRow.phase === "stopping") {
        yield* stopRun(session, runRow);
      } else if (runRow.phase === "cancelled") {
        // Stopped before its start went out: its time goes as a correction.
        yield* dropRun(runRow.id);
      } else if (runRow.phase === "running") {
        const current = yield* api.currentTimer(session.key);
        if (isRun(current, runRow)) {
          yield* markHistory(session, runRow);
          continue;
        }
        yield* settleRun(session, runRow, true);
        notices.push("Your Everhour timer was stopped outside Linday, so Linday stopped its timer too.");
      } else {
        const running = yield* store.loadRunning();
        const stillRunning =
          Option.isSome(running) && running.value.id === runRow.taskId && running.value.runningSinceMs === runRow.startedAtMs;
        const day = dayOf(runRow.startedAtMs, zone);
        const link =
          stillRunning && index === runs.length - 1 && day === today ? yield* links.linkFor(session, runRow.taskId) : null;
        if (link === null || link.everhourTaskId === null) {
          // Not mirrored: its time goes as a correction once it stops.
          yield* dropRun(runRow.id);
          continue;
        }
        const everhourTaskId = link.everhourTaskId;
        const ours = (current: Option.Option<RunningTimer>): current is Option.Some<RunningTimer> =>
          Option.isSome(current) &&
          current.value.taskId === everhourTaskId &&
          (parseEverhourStamp(current.value.startedAt) ?? 0) >= runRow.startedAtMs - PENDING_SLACK_MS;
        // Already running on that task since the run began (started in
        // Everhour after the task was chosen): adopt it, so the run it books
        // counts as linday's and is not cut short.
        const before = yield* api.currentTimer(session.key);
        const timer = yield* (
          ours(before) ? Effect.succeed(before.value) : api.startTimer(session.key, everhourTaskId, day)
        ).pipe(
          // The answer was lost: the timer may run anyway. Adopt it when it is
          // ours, so its time is not counted twice.
          Effect.catchIf(
            (error) => error.reason === "unavailable" || error.reason === "invalidResponse",
            (error) =>
              Effect.flatMap(api.currentTimer(session.key), (current) =>
                ours(current) ? Effect.succeed(current.value) : Effect.fail(error),
              ),
          ),
          Effect.catchIf(isRefusal, (error) =>
            Effect.gen(function* () {
              notices.push(`Everhour did not start the timer: ${error.message}`);
              return null;
            }),
          ),
        );
        if (timer === null) {
          yield* dropRun(runRow.id);
          continue;
        }
        // Stopped or switched in linday while the start was on its way
        // (the run is `cancelled` now): stop Everhour's timer right away.
        // A start moved meanwhile moved the run's start too.
        yield* Effect.gen(function* () {
          yield* run(sql`
            UPDATE everhour_timer_runs
            SET phase = CASE WHEN phase = 'wanted' AND EXISTS (
                               SELECT 1 FROM tasks
                               WHERE id = ${runRow.taskId} AND running_since_ms = everhour_timer_runs.started_at_ms)
                             THEN 'running' ELSE 'stopping' END,
                day = ${day}, everhour_task_id = ${timer.taskId}, started_at = ${timer.startedAt}
            WHERE id = ${runRow.id}`);
          yield* compareRunDay(sql, runRow.taskId);
          yield* invalidate([...RUNS, ...BOOKINGS]);
        }).pipe(transactional);
        const started = yield* store.loadRun(runRow.id);
        if (Option.isSome(started) && started.value.phase === "stopping") yield* stopRun(session, started.value);
      }
    }
    return notices;
  });

  /**
   * A timer started in Everhour (on the web, the phone, or by switching
   * there): linday's timer follows it, from Everhour's start, and stopping
   * it in linday stops Everhour's. An Everhour task linday has no task for
   * gets one, booked to it; it starts again when finished, since only
   * Everhour says when it is worked on. A task the user unlinked from it,
   * or several tasks booking to it, are left alone.
   */
  const followEverhourTimer = Effect.fnUntraced(function* (session: Session) {
    if ((yield* store.loadRuns()).length > 0) return;
    const current = yield* api.currentTimer(session.key);
    if (Option.isNone(current)) return;
    const timer = current.value;
    const startedAtMs = parseEverhourStamp(timer.startedAt);
    if (startedAtMs === null) return;
    yield* links.followKeys([{ taskId: timer.taskId, taskName: timer.taskName, seconds: 1 }]);
    const known = yield* links.lindayTaskFor(timer.taskId, timer.taskName);
    if (known === null && (yield* store.loadTasksOf(timer.taskId)).length > 0) return;
    const taskId = known ?? followedTaskId(timer.taskId);
    const status = Option.map(yield* store.loadStatus(taskId), (row) => row.status);
    if (known === null && Option.isSome(status)) return;
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.gen(function* () {
      if (known === null) {
        const name = timer.taskName?.trim() || timer.taskId;
        yield* commands.execute({ _tag: "CreateTask", id: taskId, title: name, presence: "booked" }, origin);
        yield* run(sql`
          INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
          VALUES (${taskId}, ${timer.taskId}, ${name}, 'picked')
          ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
            everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
        yield* invalidate(LINKS);
      } else if (isFollowedTask(taskId) && Option.contains(status, "done")) {
        yield* commands.execute({ _tag: "Reopen", taskId }, origin);
      }
      const before = yield* store.loadRunning();
      if (Option.isNone(before) || before.value.id !== taskId) {
        yield* commands.execute({ _tag: "Start", taskId }, origin);
        if (startedAtMs < now && dayOf(startedAtMs, zone) === dayOf(now, zone)) {
          yield* commands
            .execute({ _tag: "CorrectRunningStart", taskId, atMs: startedAtMs }, origin)
            .pipe(Effect.catchTag("CommandRejected", () => Effect.void));
        }
      }
      const running = yield* store.loadRunning();
      if (Option.isNone(running) || running.value.id !== taskId) return;
      yield* run(sql`
        INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase, day, everhour_task_id, started_at)
        VALUES (${taskId}, ${running.value.runningSinceMs}, 'running', ${dayOf(startedAtMs, zone)},
                ${timer.taskId}, ${timer.startedAt})`);
      // linday's timer may have run before Everhour's.
      yield* compareRunDay(sql, taskId);
      yield* invalidate([...RUNS, ...BOOKINGS]);
    }).pipe(
      transactional,
      // A finished task does not start again; Everhour's timer runs on alone.
      Effect.catchTag("CommandRejected", () => Effect.void),
    );
  });

  return { stopRun, mirrorTimers, followEverhourTimer };
};

export type Timers = ReturnType<typeof makeTimers>;
