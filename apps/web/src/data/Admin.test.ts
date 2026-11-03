import { expect, test } from "bun:test";
import type { Command } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin, type Snapshot } from "./Admin";
import { Commands } from "./Commands";
import { runTest, setLocalTime } from "./testing";

const run = Effect.fn("run")(function* (commands: ReadonlyArray<Command>) {
  for (const command of commands) yield* (yield* Commands).execute(command);
});

/** A small day of use: a labelled task worked on and finished, one planned. */
const seed = Effect.gen(function* () {
  yield* setLocalTime("2026-11-03T09:00");
  yield* run([
    { _tag: "CreateTask", id: "a", title: "Backed up", estimateMinutes: 30 },
    { _tag: "CreateTask", id: "b", title: "Planned" },
    { _tag: "CreateLabel", id: "l1", name: "work", color: "#f00" },
    { _tag: "SetLabels", taskId: "a", labelIds: ["l1"] },
    { _tag: "Plan", taskId: "b", day: "2026-11-04" },
    { _tag: "Start", taskId: "a" },
  ]);
  yield* setLocalTime("2026-11-03T09:30");
  yield* run([{ _tag: "Finish", taskId: "a" }]);
});

const exportedJson = () =>
  runTest(
    Effect.gen(function* () {
      yield* seed;
      return (yield* (yield* Admin).exportJson).json;
    }),
  );

test("an exported backup imports into an empty database unchanged", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const imported = yield* admin.importSnapshot(snapshot, { dryRun: false });
      return { imported, snapshot, again: yield* admin.exportSnapshot };
    }),
  );
  expect(result.imported.insertedCounts).toEqual({
    labels: 1,
    tasks: 2,
    task_labels: 1,
    task_days: 2,
    time_entries: 1,
    task_transitions: 2,
  });
  expect({ ...result.again, exportedAtMs: 0 }).toEqual({ ...result.snapshot, exportedAtMs: 0 });
});

test("after an import every command is refused until the app reloads", async () => {
  const json = await exportedJson();
  const reason = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.parseSnapshot(json), { dryRun: false });
      const error = yield* Effect.flip((yield* Commands).execute({ _tag: "CreateTask", id: "late", title: "Too late" }));
      return error.reason;
    }),
  );
  expect(reason).toEqual({ _tag: "StorageReplaced" });
});

test("a dry run reports the counts and changes nothing", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* run([{ _tag: "CreateTask", id: "kept", title: "Kept" }]);
      const admin = yield* Admin;
      const dry = yield* admin.importSnapshot(yield* admin.parseSnapshot(json), { dryRun: true });
      const titles = yield* sql`SELECT title FROM tasks`;
      // Commands still run: nothing was replaced.
      yield* run([{ _tag: "CreateTask", id: "after", title: "After" }]);
      return { dry, titles };
    }),
  );
  expect(result).toEqual({
    dry: {
      dryRun: true,
      deletedCounts: { labels: 0, tasks: 1, task_labels: 0, task_days: 0, time_entries: 0, task_transitions: 0 },
      insertedCounts: { labels: 1, tasks: 2, task_labels: 1, task_days: 2, time_entries: 1, task_transitions: 2 },
    },
    titles: [{ title: "Kept" }],
  });
});

test("a backup that breaks a rule across rows is refused with the rule, and the data is kept", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* run([{ _tag: "CreateTask", id: "kept", title: "Kept" }]);
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const entry = snapshot.timeEntries[0]!;
      // A second entry over the same time: every row is valid, together they overlap.
      const broken: Snapshot = { ...snapshot, timeEntries: [entry, { ...entry, id: "copy" }] };
      const error = yield* Effect.flip(admin.importSnapshot(broken, { dryRun: false }));
      return { error, titles: yield* sql`SELECT title FROM tasks` };
    }),
  );
  expect(result.error._tag).toEqual("SnapshotInvalid");
  expect(result.error.issues.some((issue) => issue.startsWith("interval entries overlap"))).toBe(true);
  expect(result.titles).toEqual([{ title: "Kept" }]);
});

test("a file that is not a backup is refused with every problem listed", async () => {
  const issues = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      return [
        (yield* Effect.flip(admin.parseSnapshot("{ not json"))).issues,
        (yield* Effect.flip(admin.parseSnapshot('{"version":2}'))).issues.length > 0,
      ];
    }),
  );
  expect(issues).toEqual([["Expected a valid JSON string"], true]);
});

test("resetting deletes everything and stops commands until reload", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* seed;
      const admin = yield* Admin;
      yield* admin.resetAllData;
      const snapshot = yield* admin.exportSnapshot;
      const error = yield* Effect.flip((yield* Commands).execute({ _tag: "CreateTask", id: "x", title: "x" }));
      return {
        rows: [snapshot.tasks, snapshot.labels, snapshot.taskDays, snapshot.timeEntries, snapshot.taskTransitions],
        reason: error.reason._tag,
      };
    }),
  );
  expect(result).toEqual({ rows: [[], [], [], [], []], reason: "StorageReplaced" });
});
