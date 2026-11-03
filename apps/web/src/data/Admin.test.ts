// @effect-diagnostics preferSchemaOverJson:off - builds malformed backup files as test input
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { Admin, CycleItems, Labels, Tasks } from "./services";
import { runTest, setLocalTime } from "./testing";

test("an exported backup file imports into an empty database unchanged", async () => {
  const { json } = await runTest(
    Effect.gen(function* () {
      yield* setLocalTime("2026-11-02T09:00");
      const tasks = yield* Tasks;
      const task = yield* tasks.create({ title: "Backed up", estimateMinutes: 30 });
      const label = yield* (yield* Labels).create({ name: "work", color: "#f00" });
      yield* tasks.addLabel(task.id, label.id);
      const item = yield* (yield* CycleItems).assign(task.id, "2026-11-02");
      yield* (yield* CycleItems).move(item, { status: "in_progress" });
      return yield* (yield* Admin).exportJson;
    }),
  );

  const result = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const imported = yield* admin.importSnapshot(snapshot, { dryRun: false });
      const again = yield* admin.exportSnapshot;
      return { imported, snapshot, again };
    }),
  );

  expect(result.imported.insertedCounts).toEqual({
    labels: 1,
    tasks: 1,
    task_labels: 1,
    cycle_items: 1,
    time_entries: 1,
    status_transitions: 2,
  });
  expect({ ...result.again, exportedAt: "" }).toEqual({ ...result.snapshot, exportedAt: "" });
});

test("a snapshot with missing or wrong fields is rejected with every issue listed", async () => {
  const error = await runTest(
    Effect.gen(function* () {
      const bad = JSON.stringify({ version: 1, exportedAt: "x", tasks: [{ id: 1 }] });
      return yield* Effect.flip((yield* Admin).parseSnapshot(bad));
    }),
  );
  expect(error._tag).toEqual("SnapshotInvalid");
  expect(error.issues.length).toBeGreaterThanOrEqual(3);
});

test("a file that is not JSON is rejected as an invalid snapshot", async () => {
  const error = await runTest(Effect.flip(Admin.use((admin) => admin.parseSnapshot("{ not json"))));
  expect(error._tag).toEqual("SnapshotInvalid");
  expect(error.issues).toEqual(["Expected a valid JSON string"]);
});

test("a failed import keeps the existing data", async () => {
  const titles = await runTest(
    Effect.gen(function* () {
      const tasks = yield* Tasks;
      yield* tasks.create({ title: "Keep me" });
      const admin = yield* Admin;
      const snapshot = yield* admin.exportSnapshot;
      // A cycle item whose task is not in the snapshot violates a foreign key.
      const broken = {
        ...snapshot,
        tasks: [],
        cycleItems: [
          {
            id: "ci",
            taskId: "missing",
            cycleId: "2026-11-02",
            status: "todo" as const,
            estimateMinutes: null,
            position: 0,
            createdAt: "",
            updatedAt: "",
          },
        ],
      };
      yield* Effect.exit(admin.importSnapshot(broken, { dryRun: false }));
      return (yield* tasks.list()).map((task) => task.title);
    }),
  );
  expect(titles).toEqual(["Keep me"]);
});
