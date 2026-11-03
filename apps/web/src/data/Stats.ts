import { CycleStat, CycleTimeEntry } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { findAll } from "./rows";

export class Stats extends Context.Service<
  Stats,
  {
    /** Per day: items by status, estimates and tracked time; optionally within [from, to]. */
    cycles(range?: { readonly from?: string; readonly to?: string }): Effect.Effect<ReadonlyArray<CycleStat>>;
    /** A day's time entries with task title and item status, for its chart. */
    cycleTimeEntries(cycleId: string): Effect.Effect<ReadonlyArray<CycleTimeEntry>>;
    /** Time entries of the latest `limit` days with tracked time, except `excludeCycleId`. */
    recentCycleTimeEntries(
      excludeCycleId: string,
      limit?: number,
    ): Effect.Effect<ReadonlyArray<CycleTimeEntry>>;
  }
>()("linday/data/Stats") {
  static readonly layer = Layer.effect(
    Stats,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const entryColumns = sql`
        te.id, te.cycle_item_id, t.title AS task_title, ci.status AS cycle_item_status,
        COALESCE(ci.estimate_minutes, t.estimate_minutes) AS estimate_minutes,
        te.started_at, te.ended_at, te.duration_seconds
        FROM time_entries te
        JOIN cycle_items ci ON ci.id = te.cycle_item_id
        JOIN tasks t ON t.id = ci.task_id`;

      const cycleStats = findAll({
        Request: Schema.Struct({ from: Schema.optional(Schema.String), to: Schema.optional(Schema.String) }),
        Result: CycleStat,
        execute: (range) => sql`
            SELECT
              ci.cycle_id,
              COUNT(*) AS total_items,
              SUM(ci.status = 'done') AS completed_items,
              SUM(ci.status = 'in_progress') AS in_progress_items,
              SUM(ci.status = 'todo') AS todo_items,
              COALESCE(SUM(COALESCE(ci.estimate_minutes, t.estimate_minutes)), 0) AS total_estimate_minutes,
              COALESCE(SUM(CASE WHEN ci.status = 'done'
                THEN COALESCE(ci.estimate_minutes, t.estimate_minutes) ELSE 0 END), 0) AS completed_estimate_minutes,
              COALESCE(SUM(te.total_seconds), 0) AS total_tracked_seconds
            FROM cycle_items ci
            JOIN tasks t ON t.id = ci.task_id
            LEFT JOIN (
              SELECT cycle_item_id, SUM(duration_seconds) AS total_seconds
              FROM time_entries WHERE duration_seconds IS NOT NULL
              GROUP BY cycle_item_id
            ) te ON te.cycle_item_id = ci.id
            WHERE ${sql.and([
              range.from === undefined ? sql`1` : sql`ci.cycle_id >= ${range.from}`,
              range.to === undefined ? sql`1` : sql`ci.cycle_id <= ${range.to}`,
            ])}
            GROUP BY ci.cycle_id
            ORDER BY ci.cycle_id`,
      });
      const entriesOfDay = findAll({
        Request: Schema.String,
        Result: CycleTimeEntry,
        execute: (cycleId) =>
          sql`SELECT ${entryColumns} WHERE ci.cycle_id = ${cycleId} ORDER BY te.started_at`,
      });
      const recentEntries = findAll({
        Request: Schema.Struct({ excludeCycleId: Schema.String, limit: Schema.Number }),
        Result: CycleTimeEntry,
        execute: ({ excludeCycleId, limit }) => sql`
            SELECT ${entryColumns}
            WHERE ci.cycle_id IN (
              SELECT DISTINCT ci2.cycle_id FROM cycle_items ci2
              JOIN time_entries te2 ON te2.cycle_item_id = ci2.id
              WHERE ci2.cycle_id != ${excludeCycleId}
              ORDER BY ci2.cycle_id DESC
              LIMIT ${limit}
            )
            ORDER BY te.started_at`,
      });

      return Stats.of({
        cycles: Effect.fn("Stats.cycles")(function* (
          range: { readonly from?: string; readonly to?: string } = {},
        ) {
          return yield* cycleStats(range);
        }),
        cycleTimeEntries: Effect.fn("Stats.cycleTimeEntries")(function* (cycleId: string) {
          return yield* entriesOfDay(cycleId);
        }),
        recentCycleTimeEntries: Effect.fn("Stats.recentCycleTimeEntries")(function* (
          excludeCycleId: string,
          limit = 7,
        ) {
          return yield* recentEntries({ excludeCycleId, limit });
        }),
      });
    }),
  );
}
