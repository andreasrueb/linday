import { expect, test } from "bun:test";
import { at, changes, context, env, interval, minutes, rejection, row, snapshot, task } from "./fixtures";
import type { Ownership } from "./ownership";

const NOW = "2026-11-03T10:00";
const linear = { _tag: "Integration", integrationId: "linear" } as const;
const everhour = { _tag: "Integration", integrationId: "everhour" } as const;

const owning = (parts: Partial<Ownership>): Ownership => ({ taskFields: new Map(), entries: new Map(), ...parts });

const linearLocks = (mode: "locked" | "writeThrough") =>
  owning({
    taskFields: new Map([
      [
        "a",
        {
          title: { integrationId: "linear", mode },
          completion: { integrationId: "linear", mode },
        },
      ],
    ]),
  });

test("a locked field can be changed by its integration only; write-through lets the user change it", () => {
  const rename = { _tag: "UpdateTask", taskId: "a", title: "Renamed" } as const;
  const locked = context([snapshot(task("a"))], { ownership: linearLocks("locked") });
  expect(rejection(rename, locked, env(NOW))).toEqual({
    _tag: "OwnedByIntegration",
    target: { _tag: "TaskField", taskId: "a", field: "title" },
    integrationId: "linear",
  });
  expect(changes(rename, locked, env(NOW, linear)).map((c) => c._tag)).toEqual(["UpdateTaskContent"]);
  expect(rejection(rename, locked, env(NOW, everhour))._tag).toEqual("OwnedByIntegration");
  const writeThrough = context([snapshot(task("a"))], { ownership: linearLocks("writeThrough") });
  expect(changes(rename, writeThrough, env(NOW)).map((c) => c._tag)).toEqual(["UpdateTaskContent"]);
});

test("an edit of an unowned field is allowed on a task whose other fields are locked", () => {
  const ctx = context([snapshot(task("a"))], { ownership: linearLocks("locked") });
  expect(changes({ _tag: "UpdateTask", taskId: "a", estimateMinutes: 30 }, ctx, env(NOW)).map((c) => c._tag)).toEqual([
    "UpdateTaskContent",
  ]);
});

test("starting work and tracking time are never owned, even with completion locked", () => {
  const ctx = context([snapshot(task("a"))], { ownership: linearLocks("locked") });
  expect(changes({ _tag: "Start", taskId: "a" }, ctx, env(NOW)).map((c) => c._tag)).toEqual([
    "SetStatus",
    "AppendTransition",
    "StartTimer",
    "InsertDay",
  ]);
  const pulled = {
    _tag: "AddTimeEntry",
    id: "d1",
    taskId: "a",
    time: { _tag: "Duration", day: "2026-11-02", durationMs: minutes(30) },
  } as const;
  expect(changes(pulled, ctx, env(NOW, everhour)).map((c) => c._tag)).toEqual([
    "InsertEntry",
    "InsertDay",
    "SetStatus",
    "AppendTransition",
  ]);
});

test("the user cannot finish a task whose completion is locked; its integration can, pausing the timer", () => {
  const running = context(
    [snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), { days: [row("a", "2026-11-03")] })],
    { ownership: linearLocks("locked") },
  );
  expect(rejection({ _tag: "Finish", taskId: "a" }, running, env(NOW))).toEqual({
    _tag: "OwnedByIntegration",
    target: { _tag: "TaskField", taskId: "a", field: "completion" },
    integrationId: "linear",
  });
  expect(changes({ _tag: "Finish", taskId: "a" }, running, env(NOW, linear)).map((c) => c._tag)).toEqual([
    "InsertEntry",
    "StopTimer",
    "SetStatus",
    "AppendTransition",
  ]);
});

test("time owned by an integration cannot be edited or deleted by the user, but goes with its task", () => {
  const entry = { ...interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00"), source: "integration" as const };
  const ctx = context([snapshot(task("a", { status: "started" }), { entries: [entry] })], {
    ownership: owning({ entries: new Map([["e1", { integrationId: "everhour", mode: "locked" }]]) }),
  });
  const ownedEntry = { _tag: "OwnedByIntegration", target: { _tag: "Entry", entryId: "e1" }, integrationId: "everhour" };
  expect([
    rejection({ _tag: "DeleteTimeEntry", entryId: "e1" }, ctx, env(NOW)),
    rejection(
      {
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: at("2026-11-02T09:00"), endedAtMs: at("2026-11-02T09:30") },
      },
      ctx,
      env(NOW),
    ),
  ]).toEqual([ownedEntry, ownedEntry]);
  expect(changes({ _tag: "DeleteTask", taskId: "a" }, ctx, env(NOW)).map((c) => c._tag)).toEqual(["DeleteTask"]);
  expect(changes({ _tag: "DeleteTimeEntry", entryId: "e1" }, ctx, env(NOW, everhour)).map((c) => c._tag)).toEqual([
    "DeleteEntry",
  ]);
});

test("while Linear owns new tasks, the user cannot create one; integrations can, and existing tasks stay usable", () => {
  const ctx = context([snapshot(task("a"))], { ownership: owning({ newTasks: "linear" }) });
  const create = { _tag: "CreateTask", id: "b", title: "Write the release notes" } as const;
  const refused = { _tag: "TasksFromIntegration", integrationId: "linear" };
  expect(rejection(create, ctx, env(NOW))).toEqual(refused);
  // Linear's sync, and Everhour's booked task for time on work linday has no task for.
  expect(changes(create, ctx, env(NOW, linear)).map((c) => c._tag)).toEqual(["InsertTask"]);
  expect(changes({ ...create, presence: "booked" }, ctx, env(NOW, everhour)).map((c) => c._tag)).toEqual(["InsertTask"]);
  // A task made before Linear came is still the user's to edit, start and delete.
  expect(changes({ _tag: "UpdateTask", taskId: "a", title: "Renamed" }, ctx, env(NOW)).map((c) => c._tag)).toEqual([
    "UpdateTaskContent",
  ]);
  expect(changes({ _tag: "Start", taskId: "a" }, ctx, env(NOW)).map((c) => c._tag)).toContain("StartTimer");
  expect(changes({ _tag: "DeleteTask", taskId: "a" }, ctx, env(NOW)).map((c) => c._tag)).toEqual(["DeleteTask"]);
  // Without the owner the same create goes through.
  expect(changes(create, context([snapshot(task("a"))]), env(NOW)).map((c) => c._tag)).toEqual(["InsertTask"]);
});
