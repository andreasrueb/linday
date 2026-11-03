import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runTest, setLocalTime } from "./testing";
import { CycleItemNotFound } from "./errors";
import { CycleItems, Tasks } from "./services";

const plannedItem = Effect.fnUntraced(function* (title: string, cycleId: string) {
  const task = yield* (yield* Tasks).create({ title });
  return yield* (yield* CycleItems).assign(task.id, cycleId);
});

/** Status plus running and finished time entries, per cycle item. */
const itemStates = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; status: string; running: number; finished: number }>`
    SELECT ci.id, ci.status,
      (SELECT COUNT(*) FROM time_entries te WHERE te.cycle_item_id = ci.id AND te.ended_at IS NULL) AS running,
      (SELECT COUNT(*) FROM time_entries te WHERE te.cycle_item_id = ci.id AND te.ended_at IS NOT NULL) AS finished
    FROM cycle_items ci`;
  return Object.fromEntries(rows.map(({ id, ...rest }) => [id, rest]));
});

test("starting a second item pauses the first and records both transitions", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const items = yield* CycleItems;
      yield* setLocalTime("2026-11-02T09:00");
      const a = yield* plannedItem("A", "2026-11-02");
      const b = yield* plannedItem("B", "2026-11-02");

      yield* items.move(a, { status: "in_progress" });
      yield* setLocalTime("2026-11-02T09:30");
      yield* items.move(b, { status: "in_progress" });

      const sql = yield* SqlClient.SqlClient;
      const transitions = yield* sql`
        SELECT from_status, to_status FROM status_transitions WHERE cycle_item_id = ${a} ORDER BY rowid`;
      const [entry] = yield* sql`SELECT duration_seconds FROM time_entries WHERE cycle_item_id = ${a}`;
      return { a, b, states: yield* itemStates, transitions, entry };
    }),
  );

  expect(result.states).toEqual({
    [result.a]: { status: "todo", running: 0, finished: 1 },
    [result.b]: { status: "in_progress", running: 1, finished: 0 },
  });
  expect(result.transitions).toEqual([
    { fromStatus: null, toStatus: "todo" },
    { fromStatus: "todo", toStatus: "in_progress" },
    { fromStatus: "in_progress", toStatus: "todo" },
  ]);
  expect(result.entry).toEqual({ durationSeconds: 1800 });
});

test("finishing an untracked carried-over copy deletes it with its time entries", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const items = yield* CycleItems;
      const task = yield* (yield* Tasks).create({ title: "Carried over" });
      const original = yield* items.assign(task.id, "2026-11-01");
      const copy = yield* items.assign(task.id, "2026-11-02");

      // Started and finished at the same instant: no tracked time.
      yield* items.move(copy, { status: "in_progress" });
      yield* items.move(copy, { status: "done" });

      const sql = yield* SqlClient.SqlClient;
      return { original, states: yield* itemStates, entries: yield* sql`SELECT id FROM time_entries` };
    }),
  );

  expect(result.states).toEqual({ [result.original]: { status: "done", running: 0, finished: 0 } });
  // The copy's entry goes with it: foreign keys are enforced.
  expect(result.entries).toEqual([]);
});

test("rescheduling an item leaves the task planned once, on the new day", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const item = yield* plannedItem("Moved", "2026-11-02");
      const moved = yield* (yield* CycleItems).reschedule(item, "2026-11-04", { position: 500 });
      const sql = yield* SqlClient.SqlClient;
      return { moved, rows: yield* sql`SELECT id, cycle_id, status, position FROM cycle_items` };
    }),
  );

  expect(result.rows).toEqual([
    { id: result.moved, cycleId: "2026-11-04", status: "todo", position: 500 },
  ]);
});

test("moving an item that does not exist fails with CycleItemNotFound", async () => {
  const error = await runTest(
    Effect.gen(function* () {
      return yield* Effect.flip((yield* CycleItems).move("missing", { status: "done" }));
    }),
  );
  expect(error).toEqual(new CycleItemNotFound({ id: "missing" }));
});
