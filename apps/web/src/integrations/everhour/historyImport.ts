import { type Command, dayOf, usualStartMinutesOn, type WorkSchedule, workdayPlanOn } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { run } from "@/data/rows";
import { toTheEnd } from "@/data/transaction";
import { addDays } from "@/lib/time";
import { type EverhourContext, origin } from "./context";
import { EverhourError, type TimeRecord } from "./EverhourApi";
import { importEntryPrefix, lastImportDay, layoutDay } from "./importPlan";
import type { Links } from "./links";
import { EverhourImportRefused, type ImportMatch, type ImportPreview, type ImportTaskRow } from "./model";
import { followedTaskId, isFollowedTask, keyOfTaskName } from "./plan";
import { PULL_DAYS } from "./pull";
import { monthsOf } from "./pullPlan";
import { IMPORTS, LINKS } from "./store";

/*
 * The history import: Everhour's days before linday had any time, turned
 * into entries on the clock (`importPlan.ts`), a month at a time, each month
 * read and written whole. The user starts it, may stop it between months,
 * and can take an import back as one: its entries carry its id, and it notes
 * the booked tasks and task choices it made.
 *
 * Its entries are Everhour's (`everhour:import:...`, source `integration`):
 * the corrections never send them, the pull never reads their days (they lie
 * before its window, and `loadPulled` leaves them out), and starting clean
 * with another account removes them with Everhour's other entries.
 */

type DayRecord = { readonly taskId: string; readonly taskName: string | null; readonly day: string; readonly seconds: number };

/** Everhour's records with a task and time, for the days linday has no time on. */
const recordsWithTask = (records: ReadonlyArray<TimeRecord>): Array<DayRecord> =>
  records.flatMap((record) =>
    record.taskId === null || record.seconds <= 0
      ? []
      : [{ taskId: record.taskId, taskName: record.taskName, day: record.day, seconds: record.seconds }],
  );

/** Each Everhour task once, by id, with the name of its first record. */
const tasksOf = (records: ReadonlyArray<DayRecord>) =>
  [...new Map(records.map((record) => [record.taskId, record])).values()].toSorted((a, b) => (a.taskId < b.taskId ? -1 : 1));

export const makeHistoryImport = (ctx: EverhourContext, links: Links, random: SecureRandom.SecureRandom["Service"]) => {
  const { sql, api, commands, follower, zone, oneAtATime, transactional, invalidate, store, credentials } = ctx;

  const connected = Effect.gen(function* () {
    const creds = yield* credentials;
    if (Option.isNone(creds)) {
      return yield* new EverhourError({ reason: "rejected", message: "Everhour is not connected." });
    }
    return creds.value;
  });

  /** The last day an import may fill now: before linday's earliest time and before the pull's days. */
  const lastDay = Effect.gen(function* () {
    const today = dayOf(yield* Clock.currentTimeMillis, zone);
    const earliest = Option.getOrNull(
      Option.flatMap(yield* store.loadEarliestEntryDay(), (row) => Option.fromNullishOr(row.day)),
    );
    return lastImportDay(addDays(today, 1 - PULL_DAYS), earliest);
  });

  const imports = Effect.gen(function* () {
    return { lastDay: yield* lastDay, imports: yield* store.loadImports() };
  }).pipe(Effect.withSpan("EverhourSync.imports"));

  /**
   * How the time of an Everhour task would find its linday task, without
   * writing anything: as the pull matches (`Links.lindayTaskFor`, then
   * Linear's issue by key, then a booked task of Everhour's).
   */
  const matchOf = Effect.fnUntraced(function* (everhourTaskId: string, everhourTaskName: string | null) {
    const linked = yield* store.loadTasksOf(everhourTaskId);
    const key = everhourTaskName === null ? null : keyOfTaskName(everhourTaskName);
    const byKey = key === null ? [] : yield* store.loadTaskByKey(key);
    const found = (match: ImportMatch, taskId: string | null) => ({ match, taskId });
    if (linked.length > 1) return found("ambiguous", null);
    if (linked.length === 1) {
      // A booked task gives way to the listed task Linear has for its key.
      const handedOver = isFollowedTask(linked[0]!.taskId) && byKey.length === 1 && everhourTaskName !== null;
      return handedOver ? found("key", byKey[0]!.taskId) : found("link", linked[0]!.taskId);
    }
    if (byKey.length === 1 && everhourTaskName !== null) return found("key", byKey[0]!.taskId);
    if (Option.isSome(follower) && key !== null && byKey.length === 0) return found("follow", null);
    if (Option.isSome(yield* store.loadStatus(followedTaskId(everhourTaskId)))) return found("unlinked", null);
    return found("new", null);
  });

  /** The range an import from `from` covers, or why there is none. */
  const rangeFrom = Effect.fnUntraced(function* (from: string) {
    const to = yield* lastDay;
    if (from > to) {
      return yield* new EverhourImportRefused({ message: `There is nothing to import from that day: the import ends on ${to}.` });
    }
    return { from, to };
  });

  /** The entries of the days in `records` whose Everhour tasks have a linday task in `taskOf`. */
  const entriesOf = (
    importId: string,
    records: ReadonlyArray<DayRecord>,
    taskOf: ReadonlyMap<string, string>,
    versions: ReadonlyArray<WorkSchedule>,
  ) => {
    const byDay = new Map<string, Array<{ everhourTaskId: string; taskId: string; seconds: number }>>();
    for (const record of records) {
      const taskId = taskOf.get(record.taskId);
      if (taskId === undefined) continue;
      byDay.set(record.day, [
        ...(byDay.get(record.day) ?? []),
        { everhourTaskId: record.taskId, taskId, seconds: record.seconds },
      ]);
    }
    const days = [...byDay.keys()].toSorted();
    const entries = days.flatMap((day) =>
      layoutDay({
        importId,
        day,
        totals: byDay.get(day)!,
        plan: workdayPlanOn(versions, day),
        startMinutes: usualStartMinutesOn(versions, day),
        zone,
      }),
    );
    const seconds = [...byDay.values()].flat().reduce((sum, total) => sum + total.seconds, 0);
    return { days: days.length, entries, seconds };
  };

  const previewImport = Effect.fn("EverhourSync.previewImport")(function* (from: string) {
    const range = yield* rangeFrom(from);
    const { key, userId } = yield* connected;
    const records: Array<TimeRecord> = [];
    for (const month of monthsOf(range.from, range.to)) records.push(...(yield* api.records(key, userId, month.from, month.to)));
    const tracked = new Set((yield* store.loadEntryDays(range)).map((row) => row.day));
    const open = recordsWithTask(records).filter((record) => !tracked.has(record.day));
    let withoutTaskSeconds = 0;
    for (const record of records) {
      if (record.seconds > 0 && record.taskId === null && !tracked.has(record.day)) withoutTaskSeconds += record.seconds;
    }
    // Tasks still to make stand in by their Everhour id: the layout does not depend on the task.
    const taskOf = new Map<string, string>();
    const tasks: Array<ImportTaskRow> = [];
    for (const task of tasksOf(open)) {
      const { match, taskId } = yield* matchOf(task.taskId, task.taskName);
      const skip = match === "ambiguous" || match === "unlinked";
      if (!skip) taskOf.set(task.taskId, taskId ?? task.taskId);
      const title = taskId === null ? null : Option.getOrNull(Option.map(yield* store.loadTaskTitle(taskId), (row) => row.title));
      tasks.push({
        everhourTaskId: task.taskId,
        everhourTaskName: task.taskName ?? task.taskId,
        match,
        seconds: open.filter((record) => record.taskId === task.taskId).reduce((sum, record) => sum + record.seconds, 0),
        taskTitle: title,
      });
    }
    const laid = entriesOf("preview", open, taskOf, yield* store.loadSchedules());
    // Days with Everhour time of which nothing comes in: linday has time on them, or all of it is on skipped tasks or none.
    const everhourOf = new Map<string, number>();
    const comingOf = new Set<string>();
    for (const record of records) {
      if (record.seconds <= 0) continue;
      everhourOf.set(record.day, (everhourOf.get(record.day) ?? 0) + record.seconds);
      if (!tracked.has(record.day) && record.taskId !== null && taskOf.has(record.taskId)) comingOf.add(record.day);
    }
    const skippedDays = [...everhourOf]
      .filter(([day]) => !comingOf.has(day))
      .map(([day, seconds]) => ({ day, seconds, reason: tracked.has(day) ? ("tracked" as const) : ("skippedTasks" as const) }))
      .toSorted((a, b) => (a.day < b.day ? -1 : 1));
    const preview: ImportPreview = {
      ...range,
      days: laid.days,
      seconds: laid.seconds,
      entries: laid.entries.length,
      newTasks: tasks.filter((task) => task.match === "new" || task.match === "follow").length,
      skippedDays,
      withoutTaskSeconds,
      tasks: tasks.toSorted((a, b) => b.seconds - a.seconds || (a.everhourTaskId < b.everhourTaskId ? -1 : 1)),
    };
    return preview;
  });

  const beginImport = Effect.fn("EverhourSync.beginImport")(function* (from: string) {
    const range = yield* rangeFrom(from);
    yield* connected;
    const id = yield* random.uuidV4();
    const months = monthsOf(range.from, range.to);
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.gen(function* () {
      yield* run(sql`
        INSERT INTO everhour_imports (id, from_day, to_day, started_at_ms, state, months_total)
        VALUES (${id}, ${range.from}, ${range.to}, ${now}, 'running', ${months.length})`);
      yield* invalidate(IMPORTS);
    }).pipe(transactional);
    return { id, months };
  });

  const refusedBy = (error: { readonly reason: { readonly _tag: string } }) =>
    new EverhourImportRefused({ message: `Linday refused the change (${error.reason._tag}); nothing of it was written.` });

  /**
   * Imports the next month of a running import: Everhour's records of it, the
   * linday tasks they land on (made and linked where the pull would make and
   * link them), and its entries, written together. A day linday has time on
   * stays as it is. Fails without writing anything of the month.
   */
  const importMonth = Effect.fn("EverhourSync.importMonth")(
    function* (importId: string) {
      const before = yield* store.loadImport(importId);
      if (Option.isNone(before)) return yield* new EverhourImportRefused({ message: "This import is no longer there." });
      const row = before.value;
      if (row.state !== "running" || row.monthsDone >= row.monthsTotal) return row;
      const { key, userId } = yield* connected;
      const month = monthsOf(row.fromDay, row.toDay)[row.monthsDone]!;
      const records = recordsWithTask(yield* api.records(key, userId, month.from, month.to));
      const tracked = new Set((yield* store.loadEntryDays(month)).map((day) => day.day));
      // Linear is asked for the issues first, as the pull does: it takes them in on its own.
      yield* links.followKeys(records.filter((record) => !tracked.has(record.day)));
      yield* Effect.gen(function* () {
        const trackedNow = new Set((yield* store.loadEntryDays(month)).map((day) => day.day));
        const open = records.filter((record) => !trackedNow.has(record.day));
        const taskOf = new Map<string, string>();
        const made: Array<{ kind: "task" | "link"; taskId: string; everhourTaskId: string }> = [];
        for (const task of tasksOf(open)) {
          // Several linday tasks booking to it: `lindayTaskFor` finds none, and nothing is made.
          const linked = yield* store.loadTasksOf(task.taskId);
          let taskId = yield* links.lindayTaskFor(task.taskId, task.taskName);
          if (taskId !== null && linked.length === 0) made.push({ kind: "link", taskId, everhourTaskId: task.taskId });
          if (taskId === null && linked.length === 0) {
            taskId = yield* links.bookedTaskFor(task.taskId, task.taskName);
            if (taskId !== null) {
              made.push({ kind: "task", taskId, everhourTaskId: task.taskId });
              made.push({ kind: "link", taskId, everhourTaskId: task.taskId });
            }
          }
          if (taskId !== null) taskOf.set(task.taskId, taskId);
        }
        const laid = entriesOf(importId, open, taskOf, yield* store.loadSchedules());
        yield* commands.executeAll(laid.entries, origin);
        for (const thing of made) {
          yield* run(sql`
            INSERT INTO everhour_import_made (import_id, kind, task_id, everhour_task_id)
            VALUES (${importId}, ${thing.kind}, ${thing.taskId}, ${thing.everhourTaskId})
            ON CONFLICT DO NOTHING`);
        }
        const now = yield* Clock.currentTimeMillis;
        // Stopped meanwhile: the month counts, and the import stays stopped.
        yield* run(sql`
          UPDATE everhour_imports
          SET months_done = months_done + 1, days = days + ${laid.days}, entries = entries + ${laid.entries.length},
              seconds = seconds + ${laid.seconds},
              state = CASE WHEN state = 'running' AND months_done + 1 = months_total THEN 'done' ELSE state END,
              finished_at_ms = CASE WHEN months_done + 1 = months_total THEN COALESCE(finished_at_ms, ${now})
                                    ELSE finished_at_ms END
          WHERE id = ${importId}`);
        yield* invalidate(IMPORTS);
      }).pipe(
        transactional,
        Effect.catchTag("CommandRejected", (error) => Effect.fail(refusedBy(error))),
      );
      return Option.getOrElse(yield* store.loadImport(importId), () => row);
    },
    (effect) => oneAtATime.withPermits(1)(effect),
    toTheEnd,
  );

  /** Stops a running import after the month it is on; what it wrote stays. */
  const cancelImport = Effect.fn("EverhourSync.cancelImport")(function* (importId: string) {
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.gen(function* () {
      yield* run(sql`
        UPDATE everhour_imports SET state = 'cancelled', finished_at_ms = ${now}
        WHERE id = ${importId} AND state = 'running'`);
      yield* invalidate(IMPORTS);
    }).pipe(transactional);
  });

  /**
   * Takes an import back: all of its entries, the days its tasks were on only
   * for them, the booked tasks it made that have nothing else (no other time,
   * no plan, no running timer), and the task choices it made for tasks left
   * without time. Nothing goes to Everhour.
   */
  const undoImport = Effect.fn("EverhourSync.undoImport")(
    function* (importId: string) {
      yield* Effect.gen(function* () {
        if (Option.isNone(yield* store.loadImport(importId))) return;
        const entries = yield* store.loadImportEntries(importEntryPrefix(importId));
        const touched = new Map(entries.map((entry) => [`${entry.taskId}|${entry.day}`, entry]));
        yield* commands.executeAll(
          [
            ...entries.map((entry): Command => ({ _tag: "DeleteTimeEntry", entryId: entry.id })),
            ...[...touched.values()].map((entry): Command => ({ _tag: "ClearWorkedDay", taskId: entry.taskId, day: entry.day })),
          ],
          origin,
        );
        const made = yield* store.loadMade(importId);
        // A task it made goes when it has nothing else; a task choice, when its task has no time and no timer running.
        const left = Effect.fnUntraced(function* (taskId: string) {
          return Option.getOrElse(yield* store.loadLeft(taskId), () => ({ entries: 0, rows: 0, running: 0 }));
        });
        for (const thing of made) {
          if (thing.kind !== "task" || Option.isNone(yield* store.loadStatus(thing.taskId))) continue;
          const { entries: time, rows, running } = yield* left(thing.taskId);
          if (time === 0 && rows === 0 && running === 0) {
            yield* commands.execute({ _tag: "DeleteTask", taskId: thing.taskId }, origin);
          }
        }
        for (const thing of made) {
          if (thing.kind !== "link") continue;
          const { entries: time, running } = yield* left(thing.taskId);
          if (time > 0 || running > 0) continue;
          yield* run(sql`
            DELETE FROM everhour_task_links WHERE task_id = ${thing.taskId} AND everhour_task_id = ${thing.everhourTaskId}`);
        }
        yield* run(sql`DELETE FROM everhour_import_made WHERE import_id = ${importId}`);
        yield* run(sql`DELETE FROM everhour_imports WHERE id = ${importId}`);
        yield* invalidate([...IMPORTS, ...LINKS]);
      }).pipe(
        transactional,
        Effect.catchTag("CommandRejected", (error) => Effect.fail(refusedBy(error))),
      );
    },
    (effect) => oneAtATime.withPermits(1)(effect),
  );

  return { imports, previewImport, beginImport, importMonth, cancelImport, undoImport };
};
