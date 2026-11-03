import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { runTest, setLocalTime } from "./testing";
import { CycleItems, Tasks, TimeEntries } from "./services";

test("editing a time entry cannot reopen a finished one or stop a running one", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const items = yield* CycleItems;
      const entries = yield* TimeEntries;
      yield* setLocalTime("2026-11-02T09:00");
      const task = yield* (yield* Tasks).create({ title: "Edited" });
      const item = yield* items.assign(task.id, "2026-11-02");
      yield* items.move(item, { status: "in_progress" });
      const [running] = yield* entries.list(item);

      const stopRunning = yield* Effect.flip(
        entries.update(item, running!.id, { startedAt: running!.startedAt, endedAt: running!.startedAt }),
      );
      yield* items.move(item, { status: "todo" });
      const reopen = yield* Effect.flip(
        entries.update(item, running!.id, { startedAt: running!.startedAt, endedAt: null }),
      );
      yield* entries.update(item, running!.id, {
        startedAt: "2026-11-02T08:00:00.000Z",
        endedAt: "2026-11-02T08:45:00.000Z",
      });
      return { item, id: running!.id, stopRunning, reopen, after: yield* entries.list(item) };
    }),
  );

  expect([result.stopRunning.message, result.reopen.message]).toEqual([
    "A running time entry stops when its item leaves In Progress",
    "A finished time entry cannot be reopened",
  ]);
  expect(result.after).toEqual([
    {
      id: result.id,
      cycleItemId: result.item,
      startedAt: "2026-11-02T08:00:00.000Z",
      endedAt: "2026-11-02T08:45:00.000Z",
      durationSeconds: 2700,
    },
  ]);
});
