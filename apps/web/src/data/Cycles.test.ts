import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { CycleItems, Cycles, Tasks, TimeEntries } from "./services";
import { runTest, setLocalTime } from "./testing";

test("rollover stops yesterday's running item at the end of its day and carries it over", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const items = yield* CycleItems;
      yield* setLocalTime("2026-11-01T22:00");
      const task = yield* (yield* Tasks).create({ title: "Left running", estimateMinutes: 180 });
      const item = yield* items.assign(task.id, "2026-11-01");
      yield* items.move(item, { status: "in_progress" });

      yield* setLocalTime("2026-11-02T08:00");
      yield* (yield* Cycles).rollover;
      // A second run (e.g. a second tab) changes nothing.
      yield* (yield* Cycles).rollover;

      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT cycle_id, status, estimate_minutes FROM cycle_items ORDER BY cycle_id`;
      const [last] = yield* sql`
        SELECT from_status, to_status, transitioned_at FROM status_transitions
        WHERE cycle_item_id = ${item} ORDER BY rowid DESC LIMIT 1`;
      return { rows, last, entries: yield* (yield* TimeEntries).list(item) };
    }),
  );

  // Zurich is UTC+1 in November: 22:00 local is 21:00Z, 23:59:59 local is 22:59:59Z.
  expect(result.rows).toEqual([
    { cycleId: "2026-11-01", status: "todo", estimateMinutes: 180 },
    // 3 h estimate minus 1:59:59 tracked = 61 minutes left, rounded up to 75.
    { cycleId: "2026-11-02", status: "todo", estimateMinutes: 75 },
  ]);
  expect(result.entries.map(({ endedAt, durationSeconds }) => ({ endedAt, durationSeconds }))).toEqual([
    { endedAt: "2026-11-01T22:59:59.000Z", durationSeconds: 7199 },
  ]);
  expect(result.last).toEqual({
    fromStatus: "in_progress",
    toStatus: "todo",
    transitionedAt: "2026-11-01T22:59:59.000Z",
  });
});
