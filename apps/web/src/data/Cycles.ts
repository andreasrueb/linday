import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { CycleItemRow, findAll, run, TimeEntryRow } from "./rows";
import { endOfDayIso, nowIso, secondsBetween } from "./time";
import { makeWrites } from "./writes";

const StaleEntryRow = Schema.Struct({ ...TimeEntryRow.fields, cycleId: Schema.String });
const StaleItemRow = Schema.Struct({
  ...CycleItemRow.fields,
  taskEstimate: Schema.NullOr(Schema.Number),
  totalTracked: Schema.Number,
});
const IdDayRow = Schema.Struct({ id: Schema.String, cycleId: Schema.String });

export class Cycles extends Context.Service<
  Cycles,
  {
    /**
     * Carry unfinished items from past days over to today. Safe to repeat:
     * a task already planned for today is left alone.
     *
     *  1. Running timers on past days stop at the end of their day.
     *  2. Items still in progress there go back to todo at that time.
     *  3. Each task's latest unfinished past item gets a copy for today,
     *     estimated with the time that is left (in 15 minute steps).
     */
    readonly rollover: Effect.Effect<void>;
  }
>()("linday/data/Cycles") {
  static readonly layer = Layer.effect(
    Cycles,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const zone = yield* DateTime.CurrentTimeZone;
      const writes = makeWrites(sql, random);

      const staleEntriesBefore = findAll({
        Request: Schema.String,
        Result: StaleEntryRow,
        execute: (day) => sql`
          SELECT te.*, ci.cycle_id FROM time_entries te
          JOIN cycle_items ci ON ci.id = te.cycle_item_id
          WHERE te.ended_at IS NULL AND ci.cycle_id < ${day} AND ci.status != 'done'`,
      });
      const inProgressBefore = findAll({
        Request: Schema.String,
        Result: IdDayRow,
        execute: (day) =>
          sql`SELECT id, cycle_id FROM cycle_items WHERE cycle_id < ${day} AND status = 'in_progress'`,
      });
      // Per task, its latest unfinished item before `day`, unless it is already planned for `day`.
      const staleItemsBefore = findAll({
        Request: Schema.String,
        Result: StaleItemRow,
        execute: (day) => sql`
          SELECT ci.*, t.estimate_minutes AS task_estimate,
                 COALESCE((
                   SELECT SUM(te.duration_seconds) FROM time_entries te
                   JOIN cycle_items ci2 ON ci2.id = te.cycle_item_id
                   WHERE ci2.task_id = ci.task_id AND te.duration_seconds IS NOT NULL
                 ), 0) AS total_tracked
          FROM cycle_items ci
          JOIN tasks t ON t.id = ci.task_id
          WHERE ci.cycle_id < ${day} AND ci.status != 'done'
            AND NOT EXISTS (
              SELECT 1 FROM cycle_items ci3 WHERE ci3.task_id = ci.task_id AND ci3.cycle_id = ${day}
            )
            AND ci.cycle_id = (
              SELECT MAX(ci4.cycle_id) FROM cycle_items ci4
              WHERE ci4.task_id = ci.task_id AND ci4.cycle_id < ${day} AND ci4.status != 'done'
            )`,
      });

      const rollover = Effect.gen(function* () {
        const day = DateTime.formatIsoDate(DateTime.setZone(yield* DateTime.now, zone));
        const now = yield* nowIso;

        const staleEntries = yield* staleEntriesBefore(day);
        for (const entry of staleEntries) {
          const endedAt = endOfDayIso(entry.cycleId, zone);
          yield* writes.closeEntry(entry, endedAt, Math.max(0, secondsBetween(entry.startedAt, endedAt)));
        }

        const pastInProgress = yield* inProgressBefore(day);
        for (const item of pastInProgress) {
          yield* run(sql`UPDATE cycle_items SET ${sql.update({ status: "todo", updatedAt: now })}
                         WHERE id = ${item.id}`);
          yield* writes.recordTransition(item.id, "in_progress", "todo", endOfDayIso(item.cycleId, zone));
        }

        const staleItems = yield* staleItemsBefore(day);

        for (const item of staleItems) {
          const remaining =
            item.taskEstimate === null
              ? null
              : Math.max(15, Math.ceil((item.taskEstimate - Math.floor(item.totalTracked / 60)) / 15) * 15);
          const id = yield* random.uuidV4();
          yield* run(sql`INSERT INTO cycle_items ${sql.insert({
            id,
            taskId: item.taskId,
            cycleId: day,
            status: "todo",
            estimateMinutes: remaining,
            position: item.position,
            createdAt: now,
            updatedAt: now,
          })}`);
          yield* writes.recordTransition(id, null, "todo", now);
        }
      }).pipe(
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
        Effect.withSpan("Cycles.rollover"),
      );

      return Cycles.of({ rollover });
    }),
  );
}
