import { type Command, dayOf, nextDay, type TaskPresence } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { run } from "@/data/rows";
import { toTheEnd } from "@/data/transaction";
import { addDays } from "@/lib/time";
import { type EverhourContext, origin, type Session } from "./context";
import { EverhourError, isNoAccess, type TimeRecord } from "./EverhourApi";
import type { Links } from "./links";
import { EVERHOUR } from "./plan";
import { dayTotals, monthsOf, outsideShares, pulledEntries, pulledEntryCommands } from "./pullPlan";
import { RECORDS } from "./store";

/*
 * Everhour's totals read back: the records of recent days, what a record
 * holds beyond linday's share as one entry per task and day, the day totals
 * the balance counts, and older months on request. Time removed in Everhour
 * is never put back.
 */

/** How many days back Everhour's totals are read, today included. */
export const PULL_DAYS = 14;

export const makePull = (ctx: EverhourContext, links: Links) => {
  const { sql, api, commands, zone, oneAtATime, transactional, invalidate, store, credentials } = ctx;

  /** Writes Everhour's total of every day in `range`, 0 for a day without records. */
  const putDayTotals = Effect.fnUntraced(function* (
    range: { readonly from: string; readonly to: string },
    records: ReadonlyArray<{ readonly day: string; readonly seconds: number }>,
  ) {
    for (const { day, seconds } of dayTotals(range, records)) {
      yield* run(sql`
        INSERT INTO everhour_days (day, seconds) VALUES (${day}, ${seconds})
        ON CONFLICT (day) DO UPDATE SET seconds = excluded.seconds`);
    }
  });

  // History and regular sync must compare against the same snapshot. Reading
  // history only updates the cache. It never books or edits a local entry.
  const saveRecords = Effect.fnUntraced(function* (
    range: { readonly from: string; readonly to: string },
    records: ReadonlyArray<TimeRecord>,
  ) {
    yield* Effect.gen(function* () {
      // Retain known task IDs so a deleted record can still be compared with a booking.
      yield* run(sql`UPDATE everhour_records SET seconds = 0 WHERE day >= ${range.from} AND day <= ${range.to}`);
      for (const record of records) {
        if (record.taskId === null) continue;
        yield* run(sql`
          INSERT INTO everhour_records (everhour_task_id, everhour_task_name, day, seconds)
          VALUES (${record.taskId}, ${record.taskName ?? record.taskId}, ${record.day}, ${record.seconds})
          ON CONFLICT (everhour_task_id, day) DO UPDATE SET seconds = excluded.seconds, everhour_task_name = excluded.everhour_task_name`);
      }
      yield* putDayTotals(range, records);
      yield* invalidate(RECORDS);
    }).pipe(transactional);
  });

  const readHistory = Effect.fn("EverhourSync.readHistory")(
    function* (from: string, to: string) {
      const creds = yield* credentials;
      if (Option.isNone(creds)) {
        return yield* new EverhourError({ reason: "rejected", message: "Everhour is not connected." });
      }
      const { key, userId } = creds.value;
      let days = 0;
      for (const month of monthsOf(from, to)) {
        const records = yield* api.records(key, userId, month.from, month.to);
        // An account that may not read time off still gets its day totals.
        const timeOff = yield* api
          .timeOff(key, userId, month.from, month.to)
          .pipe(Effect.catchIf(isNoAccess, () => Effect.succeed(null)));
        yield* saveRecords(month, records);
        if (timeOff === null) continue;
        yield* commands.execute({ _tag: "ReplaceTimeOff", source: EVERHOUR, ...month, entries: timeOff }, origin).pipe(
          Effect.catchTag("CommandRejected", (error) =>
            Effect.fail(
              new EverhourError({
                reason: "invalidResponse",
                message: `Everhour's time off could not be saved (${error.reason._tag}).`,
              }),
            ),
          ),
        );
      }
      for (const month of monthsOf(from, to)) {
        for (let day = month.from; day <= month.to; day = nextDay(day)) days++;
      }
      return { days };
    },
    (effect) => oneAtATime.withPermits(1)(effect),
    toTheEnd,
  );

  /**
   * Reads Everhour's totals of recent days and shows what a record holds
   * beyond linday's share as an entry of Everhour's. Runs after the timers
   * and corrections, so linday's share is up to date; a running timer is
   * not in a record yet, on either side.
   */
  const pull = Effect.fnUntraced(function* (session: Session) {
    const today = dayOf(yield* Clock.currentTimeMillis, zone);
    const range = { from: addDays(today, 1 - PULL_DAYS), to: today };
    const records = (yield* api.records(session.key, session.userId, range.from, range.to)).flatMap((record) =>
      record.taskId === null ? [] : [{ ...record, taskId: record.taskId }],
    );
    yield* saveRecords(range, records);

    // Everhour tasks with time: matched to a task by key first.
    const withTime = [...new Map(records.filter((record) => record.seconds > 0).map((r) => [r.taskId, r])).values()];
    for (const record of withTime) yield* links.lindayTaskFor(record.taskId, record.taskName);
    const booked = yield* store.loadBooked(range);
    const tasksByEverhourTask = Effect.fnUntraced(function* () {
      const tasksOf = new Map<string, Array<{ taskId: string; presence: TaskPresence }>>();
      for (const link of yield* store.loadLinked()) {
        tasksOf.set(link.everhourTaskId, [...(tasksOf.get(link.everhourTaskId) ?? []), link]);
      }
      return tasksOf;
    });

    // Time outside the list that linday holds nowhere else: Linear takes in
    // the issue as a booked task, else it is booked under Everhour's name;
    // such a task gives way once Linear has the issue.
    const first = outsideShares(records, yield* tasksByEverhourTask(), booked);
    const outside = withTime.filter((record) =>
      records.some((other) => other.taskId === record.taskId && (first.get(`${other.taskId}|${other.day}`) ?? 0) > 0),
    );
    yield* links.followKeys(outside);
    for (const record of outside) {
      const taskId = yield* links.lindayTaskFor(record.taskId, record.taskName);
      if (taskId === null && (yield* store.loadTasksOf(record.taskId)).length === 0) {
        yield* links
          .bookedTaskFor(record.taskId, record.taskName)
          .pipe(Effect.catchTag("CommandRejected", () => Effect.succeed(null)));
      }
    }

    const wanted = pulledEntries(records, yield* tasksByEverhourTask(), booked);
    const execute = (command: Command) =>
      commands.execute(command, origin).pipe(Effect.catchTag("CommandRejected", () => Effect.void));
    for (const command of pulledEntryCommands(yield* store.loadPulled(range), wanted)) yield* execute(command);
  });

  return { pull, readHistory };
};
