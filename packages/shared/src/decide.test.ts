import { describe, expect, test } from "bun:test";
import { at, changes, context, env, interval, minutes, rejection, row, snapshot, task } from "./fixtures";
import type { SaveTimeOff as SaveTimeOffCommand } from "./commands";
import { OWN_TIME_OFF, type TimeOff, type TimeOffEntry } from "./model";
import { DEFAULT_WORK_SCHEDULE } from "./schedule";

const TODAY = "2026-11-03";
const NOW = "2026-11-03T10:00";
const now = at(NOW);

describe("timer", () => {
  test("starting a ready task marks it started, runs the timer and puts it on today", () => {
    expect(changes({ _tag: "Start", taskId: "a" }, context([snapshot(task("a"))]), env(NOW))).toEqual([
      { _tag: "SetStatus", taskId: "a", from: "ready", to: "started", doneAtMs: null, doneDay: null },
      { _tag: "AppendTransition", taskId: "a", from: "ready", to: "started", atMs: now, day: TODAY },
      { _tag: "StartTimer", taskId: "a", atMs: now },
      { _tag: "InsertDay", row: row("a", TODAY, { kind: "worked", createdAtMs: now }) },
    ]);
  });

  test("starting a task pauses the running one at the same instant", () => {
    const a = snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), {
      days: [row("a", TODAY)],
    });
    const b = snapshot(task("b", { status: "started" }), { days: [row("b", TODAY, { position: 2000 })] });
    expect(changes({ _tag: "Start", taskId: "b" }, context([a, b]), env(NOW))).toEqual([
      { _tag: "InsertEntry", entry: { ...interval("new:0", "a", "2026-11-03T09:00", NOW) } },
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: now, discarded: false, midnight: false },
      { _tag: "StartTimer", taskId: "b", atMs: now },
    ]);
  });

  test("starting the running task again changes nothing, so its elapsed time is kept", () => {
    const a = snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }));
    expect(changes({ _tag: "Start", taskId: "a" }, context([a]), env(NOW))).toEqual([]);
  });

  test("a done task cannot be started, and a clock behind recorded time cannot start one", () => {
    expect([
      rejection(
        { _tag: "Start", taskId: "a" },
        context([snapshot(task("a", { status: "done", doneAtMs: 1, doneDay: TODAY }))]),
        env(NOW),
      ),
      rejection(
        { _tag: "Start", taskId: "a" },
        context([snapshot(task("a"))], { latestIntervalEndMs: at("2026-11-03T10:30") }),
        env(NOW),
      ),
      rejection({ _tag: "Start", taskId: "missing" }, context([]), env(NOW)),
    ]).toEqual([
      { _tag: "TaskIsDone", taskId: "a" },
      { _tag: "ClockMovedBackwards" },
      { _tag: "TaskNotFound", taskId: "missing" },
    ]);
  });

  const running = () =>
    context([snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), { days: [row("a", TODAY)] })]);

  test("pausing closes the running segment as one timer entry", () => {
    expect(changes({ _tag: "Pause", taskId: "a" }, running(), env("2026-11-03T09:30"))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T09:00", "2026-11-03T09:30") },
      {
        _tag: "StopTimer",
        taskId: "a",
        startedAtMs: at("2026-11-03T09:00"),
        atMs: at("2026-11-03T09:30"),
        discarded: false,
        midnight: false,
      },
    ]);
  });

  test("a pause at the start instant writes no entry, and a pause outside the segment is refused", () => {
    expect(changes({ _tag: "Pause", taskId: "a", atMs: at("2026-11-03T09:00") }, running(), env(NOW))).toEqual([
      {
        _tag: "StopTimer",
        taskId: "a",
        startedAtMs: at("2026-11-03T09:00"),
        atMs: at("2026-11-03T09:00"),
        discarded: false,
        midnight: false,
      },
    ]);
    expect([
      rejection({ _tag: "Pause", taskId: "a", atMs: at("2026-11-03T08:59") }, running(), env(NOW)),
      rejection({ _tag: "Pause", taskId: "a", atMs: at("2026-11-03T10:01") }, running(), env(NOW)),
    ]).toEqual([{ _tag: "InvalidInterval" }, { _tag: "InvalidInterval" }]);
  });

  test("the running start can move earlier within today, but not before recorded time or midnight", () => {
    expect(changes({ _tag: "CorrectRunningStart", taskId: "a", atMs: at("2026-11-03T08:30") }, running(), env(NOW))).toEqual([
      { _tag: "CorrectTimerStart", taskId: "a", from: at("2026-11-03T09:00"), to: at("2026-11-03T08:30") },
    ]);
    const withEntry = { ...running(), latestIntervalEndMs: at("2026-11-03T08:45") };
    expect([
      rejection({ _tag: "CorrectRunningStart", taskId: "a", atMs: at("2026-11-02T23:00") }, running(), env(NOW)),
      rejection({ _tag: "CorrectRunningStart", taskId: "a", atMs: at("2026-11-03T08:30") }, withEntry, env(NOW)),
      rejection(
        { _tag: "CorrectRunningStart", taskId: "b", atMs: at("2026-11-03T09:30") },
        context([snapshot(task("b"))]),
        env(NOW),
      ),
    ]).toEqual([{ _tag: "CrossesMidnight" }, { _tag: "ClockMovedBackwards" }, { _tag: "NotRunning", taskId: "b" }]);
  });

  test("discarding the running segment stops the timer without keeping time", () => {
    expect(changes({ _tag: "DiscardRunningSegment", taskId: "a" }, running(), env(NOW))).toEqual([
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: now, discarded: true, midnight: false },
    ]);
  });
});

describe("finish and reopen", () => {
  test("finishing keeps future rows with recorded work and deletes the others", () => {
    // An entry dated the 4th exists after a time-zone change; the 5th is only planned.
    const a = snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), {
      days: [row("a", TODAY), row("a", "2026-11-04", { plannedMinutes: 60 }), row("a", "2026-11-05")],
      entries: [interval("e1", "a", "2026-11-04T08:00", "2026-11-04T09:00")],
    });
    expect(changes({ _tag: "Finish", taskId: "a" }, context([a]), env(NOW))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T09:00", NOW) },
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: now, discarded: false, midnight: false },
      { _tag: "SetStatus", taskId: "a", from: "started", to: "done", doneAtMs: now, doneDay: TODAY },
      { _tag: "AppendTransition", taskId: "a", from: "started", to: "done", atMs: now, day: TODAY },
      {
        _tag: "UpdateDay",
        before: row("a", "2026-11-04", { plannedMinutes: 60 }),
        after: row("a", "2026-11-04", { kind: "worked" }),
      },
      { _tag: "DeleteDay", row: row("a", "2026-11-05") },
    ]);
  });

  test("a task never started can be finished directly", () => {
    expect(changes({ _tag: "Finish", taskId: "a" }, context([snapshot(task("a"))]), env(NOW))).toEqual([
      { _tag: "SetStatus", taskId: "a", from: "ready", to: "done", doneAtMs: now, doneDay: TODAY },
      { _tag: "AppendTransition", taskId: "a", from: "ready", to: "done", atMs: now, day: TODAY },
      { _tag: "InsertDay", row: row("a", TODAY, { kind: "worked", createdAtMs: now }) },
    ]);
  });

  test("reopening makes the task started but not running, carried on today", () => {
    const a = snapshot(task("a", { status: "done", doneAtMs: 1, doneDay: TODAY }), {
      days: [row("a", TODAY, { kind: "worked" })],
    });
    expect(changes({ _tag: "Reopen", taskId: "a" }, context([a]), env(NOW))).toEqual([
      { _tag: "SetStatus", taskId: "a", from: "done", to: "started", doneAtMs: null, doneDay: null },
      { _tag: "AppendTransition", taskId: "a", from: "done", to: "started", atMs: now, day: TODAY },
      { _tag: "UpdateDay", before: row("a", TODAY, { kind: "worked" }), after: row("a", TODAY, { kind: "carried" }) },
    ]);
  });
});

describe("planning", () => {
  test("a new plan goes after the visible rows of the day, ignoring rows removed from it", () => {
    const ctx = context([
      snapshot(task("a")),
      snapshot(task("b"), { days: [row("b", "2026-11-04")] }),
      snapshot(task("c"), { days: [row("c", "2026-11-04", { kind: "unplanned", position: 5000 })] }),
    ]);
    expect(changes({ _tag: "Plan", taskId: "a", day: "2026-11-04" }, ctx, env(NOW))).toEqual([
      { _tag: "InsertDay", row: row("a", "2026-11-04", { position: 2000, createdAtMs: now }) },
    ]);
  });

  test("planning a day the task was removed from shows it again at the end", () => {
    const ctx = context([
      snapshot(task("a"), { days: [row("a", TODAY, { kind: "unplanned", position: 500 })] }),
      snapshot(task("b"), { days: [row("b", TODAY)] }),
    ]);
    expect(changes({ _tag: "Plan", taskId: "a", day: TODAY }, ctx, env(NOW))).toEqual([
      {
        _tag: "UpdateDay",
        before: row("a", TODAY, { kind: "unplanned", position: 500 }),
        after: row("a", TODAY, { position: 2000 }),
      },
    ]);
  });

  test("unplanning deletes a future plan, but keeps today's and worked days as removed", () => {
    const ctx = context([
      snapshot(task("a", { status: "started" }), {
        days: [row("a", "2026-11-02"), row("a", TODAY, { kind: "carried" }), row("a", "2026-11-05")],
        entries: [interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00")],
      }),
    ]);
    expect([
      changes({ _tag: "Unplan", taskId: "a", day: "2026-11-05" }, ctx, env(NOW)),
      changes({ _tag: "Unplan", taskId: "a", day: TODAY }, ctx, env(NOW)),
      changes({ _tag: "Unplan", taskId: "a", day: "2026-11-02" }, ctx, env(NOW)),
    ]).toEqual([
      [{ _tag: "DeleteDay", row: row("a", "2026-11-05") }],
      [{ _tag: "UpdateDay", before: row("a", TODAY, { kind: "carried" }), after: row("a", TODAY, { kind: "unplanned" }) }],
      [{ _tag: "UpdateDay", before: row("a", "2026-11-02"), after: row("a", "2026-11-02", { kind: "unplanned" }) }],
    ]);
  });

  test("unplanning today pauses the running task first, so no running task is hidden", () => {
    const ctx = context([
      snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), { days: [row("a", TODAY)] }),
    ]);
    expect(changes({ _tag: "Unplan", taskId: "a", day: TODAY }, ctx, env(NOW))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T09:00", NOW) },
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: now, discarded: false, midnight: false },
      { _tag: "UpdateDay", before: row("a", TODAY), after: row("a", TODAY, { kind: "unplanned" }) },
    ]);
  });

  test("rescheduling to the same day changes nothing", () => {
    const ctx = context([snapshot(task("a"), { days: [row("a", "2026-11-04")] })]);
    expect(changes({ _tag: "Reschedule", taskId: "a", from: "2026-11-04", to: "2026-11-04" }, ctx, env(NOW))).toEqual([]);
  });

  test("rescheduling a worked day moves the plan and keeps the day as removed", () => {
    const ctx = context([
      snapshot(task("a", { status: "started" }), {
        days: [row("a", TODAY, { plannedMinutes: 60 })],
        entries: [interval("e1", "a", "2026-11-03T08:00", "2026-11-03T08:10")],
      }),
    ]);
    expect(changes({ _tag: "Reschedule", taskId: "a", from: TODAY, to: "2026-11-04" }, ctx, env(NOW))).toEqual([
      { _tag: "InsertDay", row: row("a", "2026-11-04", { plannedMinutes: 60, createdAtMs: now }) },
      {
        _tag: "UpdateDay",
        before: row("a", TODAY, { plannedMinutes: 60 }),
        after: row("a", TODAY, { kind: "unplanned" }),
      },
    ]);
  });

  test("rescheduling onto a day that already has the task keeps that day's plan", () => {
    const ctx = context([
      snapshot(task("a"), {
        days: [row("a", "2026-11-04", { plannedMinutes: 15, position: 3000 }), row("a", "2026-11-05", { plannedMinutes: 60 })],
      }),
    ]);
    expect(
      changes(
        { _tag: "Reschedule", taskId: "a", from: "2026-11-05", to: "2026-11-04", placement: { afterTaskId: null } },
        ctx,
        env(NOW),
      ),
    ).toEqual([{ _tag: "DeleteDay", row: row("a", "2026-11-05", { plannedMinutes: 60 }) }]);
  });

  test("reordering into a gap that has no room left renumbers the day", () => {
    const ctx = context([
      snapshot(task("a"), { days: [row("a", TODAY, { position: 5 })] }),
      snapshot(task("b"), { days: [row("b", TODAY, { position: 1 })] }),
      snapshot(task("c"), { days: [row("c", TODAY, { position: 1 + Number.EPSILON })] }),
    ]);
    expect(changes({ _tag: "Reorder", taskId: "a", day: TODAY, placement: { afterTaskId: "b" } }, ctx, env(NOW))).toEqual([
      { _tag: "UpdateDay", before: row("b", TODAY, { position: 1 }), after: row("b", TODAY, { position: 1000 }) },
      {
        _tag: "UpdateDay",
        before: row("c", TODAY, { position: 1 + Number.EPSILON }),
        after: row("c", TODAY, { position: 3000 }),
      },
      { _tag: "UpdateDay", before: row("a", TODAY, { position: 5 }), after: row("a", TODAY, { position: 2000 }) },
    ]);
  });

  test("a done task cannot be planned", () => {
    const ctx = context([snapshot(task("a", { status: "done", doneAtMs: 1, doneDay: TODAY }))]);
    expect(rejection({ _tag: "Plan", taskId: "a", day: "2026-11-04" }, ctx, env(NOW))).toEqual({
      _tag: "TaskIsDone",
      taskId: "a",
    });
  });
});

describe("time entries", () => {
  const add = (taskId: string, from: string, to: string, id = "m1") =>
    ({ _tag: "AddTimeEntry", id, taskId, time: { _tag: "Interval", startedAtMs: at(from), endedAtMs: at(to) } }) as const;

  test("time can be backfilled on an earlier day after later time was recorded", () => {
    const ctx = context([snapshot(task("a"))], { latestIntervalEndMs: at("2026-11-03T11:00") });
    expect(changes(add("a", "2026-11-02T09:00", "2026-11-02T10:00"), ctx, env("2026-11-03T15:00"))).toEqual([
      { _tag: "InsertEntry", entry: { ...interval("m1", "a", "2026-11-02T09:00", "2026-11-02T10:00"), source: "manual" } },
      { _tag: "InsertDay", row: row("a", "2026-11-02", { kind: "worked", createdAtMs: at("2026-11-03T15:00") }) },
      { _tag: "SetStatus", taskId: "a", from: "ready", to: "started", doneAtMs: null, doneDay: null },
      { _tag: "AppendTransition", taskId: "a", from: "ready", to: "started", atMs: at("2026-11-03T15:00"), day: TODAY },
    ]);
  });

  test("an entry over midnight is stored as one entry per day", () => {
    const ctx = context([snapshot(task("a", { status: "started" }))]);
    const result = changes(add("a", "2026-11-02T23:50", "2026-11-03T00:20"), ctx, env(NOW));
    expect(result.flatMap((c) => (c._tag === "InsertEntry" ? [[c.entry.id, c.entry.day, c.entry.durationMs]] : []))).toEqual([
      ["m1", "2026-11-02", minutes(10)],
      ["m1:1", TODAY, minutes(20)],
    ]);
  });

  test("an entry may touch another one but not overlap it or the running segment", () => {
    const other = interval("x", "b", "2026-11-03T08:30", "2026-11-03T09:00");
    const ctx = context([snapshot(task("a", { status: "started" }))], { overlapping: [other] });
    expect(rejection(add("a", "2026-11-03T08:45", "2026-11-03T09:15"), ctx, env(NOW))).toEqual({ _tag: "TimeOverlap" });
    expect(changes(add("a", "2026-11-03T09:00", "2026-11-03T09:15"), ctx, env(NOW)).map((c) => c._tag)).toEqual([
      "InsertEntry",
      "InsertDay",
    ]);
    const runningB = context([
      snapshot(task("a", { status: "started" })),
      snapshot(task("b", { status: "started", runningSinceMs: at("2026-11-03T09:00") })),
    ]);
    expect(rejection(add("a", "2026-11-03T09:30", "2026-11-03T09:45"), runningB, env(NOW))).toEqual({ _tag: "TimeOverlap" });
  });

  test("an interval in the future or of zero length is refused", () => {
    const ctx = context([snapshot(task("a"))]);
    expect([
      rejection(add("a", "2026-11-03T09:00", "2026-11-03T10:30"), ctx, env(NOW)),
      rejection(add("a", "2026-11-03T09:00", "2026-11-03T09:00"), ctx, env(NOW)),
    ]).toEqual([{ _tag: "InvalidInterval" }, { _tag: "InvalidInterval" }]);
  });

  const duration = {
    _tag: "AddTimeEntry",
    id: "d1",
    taskId: "a",
    time: { _tag: "Duration", day: "2026-11-02", durationMs: minutes(120) },
  } as const;
  const everhour = { _tag: "Integration", integrationId: "everhour" } as const;
  const durationEntry = {
    id: "d1",
    taskId: "a",
    day: "2026-11-02",
    startedAtMs: null,
    endedAtMs: null,
    durationMs: minutes(120),
    source: "integration",
  } as const;

  test("only an integration can add a duration-only entry", () => {
    const ctx = context([snapshot(task("a", { status: "started" }))]);
    expect(rejection(duration, ctx, env(NOW))).toEqual({ _tag: "IntegrationOnly" });
    expect(changes(duration, ctx, env(NOW, everhour))).toEqual([
      { _tag: "InsertEntry", entry: durationEntry },
      { _tag: "InsertDay", row: row("a", "2026-11-02", { kind: "worked", createdAtMs: now }) },
    ]);
  });

  test("retrying a duration-only entry with the same id is a no-op, with other data a conflict", () => {
    const ctx = context([snapshot(task("a", { status: "started" }), { entries: [durationEntry] })]);
    expect(changes(duration, ctx, env(NOW, everhour))).toEqual([]);
    expect(rejection({ ...duration, time: { ...duration.time, durationMs: minutes(90) } }, ctx, env(NOW, everhour))).toEqual({
      _tag: "IdConflict",
      id: "d1",
    });
  });

  test("editing moves an entry to another day and puts the task on that day", () => {
    const entry = interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00");
    const ctx = context([snapshot(task("a", { status: "started" }), { days: [row("a", "2026-11-02")], entries: [entry] })]);
    expect(
      changes(
        {
          _tag: "EditTimeEntry",
          entryId: "e1",
          time: { _tag: "Interval", startedAtMs: at("2026-11-01T09:00"), endedAtMs: at("2026-11-01T09:30") },
        },
        ctx,
        env(NOW),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: entry, after: interval("e1", "a", "2026-11-01T09:00", "2026-11-01T09:30") },
      { _tag: "InsertDay", row: row("a", "2026-11-01", { kind: "worked", createdAtMs: now }) },
    ]);
  });

  test("an edit cannot change an entry's shape or cross midnight", () => {
    const entry = interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00");
    const ctx = context([snapshot(task("a", { status: "started" }), { entries: [entry] })]);
    expect([
      rejection({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Duration", durationMs: 1 } }, ctx, env(NOW)),
      rejection(
        {
          _tag: "EditTimeEntry",
          entryId: "e1",
          time: { _tag: "Interval", startedAtMs: at("2026-11-02T23:00"), endedAtMs: at("2026-11-03T01:00") },
        },
        ctx,
        env(NOW),
      ),
      rejection({ _tag: "EditTimeEntry", entryId: "nope", time: { _tag: "Duration", durationMs: 1 } }, ctx, env(NOW)),
    ]).toEqual([
      { _tag: "EntryShapeMismatch", entryId: "e1" },
      { _tag: "CrossesMidnight" },
      { _tag: "EntryNotFound", entryId: "nope" },
    ]);
  });
});

describe("timeline adjustments", () => {
  test("ShiftBoundary moves the seam between two different tasks' entries atomically", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:30");
    const e2 = interval("e2", "b", "2026-11-03T10:30", "2026-11-03T11:30");
    const ctx = context([
      snapshot(task("a", { status: "started" }), { entries: [e1] }),
      snapshot(task("b", { status: "started" }), { entries: [e2] }),
    ]);
    expect(
      changes(
        { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Entry", entryId: "e2" }, atMs: at("2026-11-03T10:15") },
        ctx,
        env("2026-11-03T12:00"),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: e1, after: interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:15") },
      { _tag: "UpdateEntry", before: e2, after: interval("e2", "b", "2026-11-03T10:15", "2026-11-03T11:30") },
      { _tag: "InsertDay", row: row("b", TODAY, { kind: "worked", createdAtMs: at("2026-11-03T12:00") }) },
    ]);
  });

  test("ShiftBoundary stitches two entries of the same task into one continuous entry", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:00");
    const e2 = interval("e2", "a", "2026-11-03T10:15", "2026-11-03T11:00");
    const ctx = context([snapshot(task("a", { status: "started" }), { entries: [e1, e2] })]);
    expect(
      changes(
        { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Entry", entryId: "e2" }, atMs: at("2026-11-03T10:00") },
        ctx,
        env("2026-11-03T12:00"),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: e1, after: interval("e1", "a", "2026-11-03T09:00", "2026-11-03T11:00") },
      { _tag: "DeleteEntry", entry: e2 },
    ]);
  });

  test("ShiftBoundary pulls a running timer back together with the previous entry", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:40");
    const ctx = context([
      snapshot(task("a", { status: "started" }), { entries: [e1] }),
      snapshot(task("b", { status: "started", runningSinceMs: at("2026-11-03T10:40") })),
    ]);
    expect(
      changes(
        { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Running", taskId: "b" }, atMs: at("2026-11-03T10:15") },
        ctx,
        env("2026-11-03T10:45"),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: e1, after: interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:15") },
      { _tag: "CorrectTimerStart", taskId: "b", from: at("2026-11-03T10:40"), to: at("2026-11-03T10:15") },
    ]);
  });

  test("ShiftBoundary stitches a previous entry into the same task's running timer", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:00");
    const ctx = context([snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T10:15") }), { entries: [e1] })]);
    expect(
      changes(
        { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Running", taskId: "a" }, atMs: at("2026-11-03T10:00") },
        ctx,
        env("2026-11-03T10:45"),
      ),
    ).toEqual([
      { _tag: "DeleteEntry", entry: e1 },
      { _tag: "CorrectTimerStart", taskId: "a", from: at("2026-11-03T10:15"), to: at("2026-11-03T09:00") },
    ]);
  });

  test("ShiftBoundary rejects an intervening third entry", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:00");
    const mid = interval("mid", "c", "2026-11-03T10:00", "2026-11-03T10:15");
    const e2 = interval("e2", "b", "2026-11-03T10:15", "2026-11-03T11:00");
    const ctx = {
      ...context([
        snapshot(task("a", { status: "started" }), { entries: [e1] }),
        snapshot(task("b", { status: "started" }), { entries: [e2] }),
      ]),
      overlapping: [e1, mid, e2],
    };
    expect(
      rejection(
        { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Entry", entryId: "e2" }, atMs: at("2026-11-03T10:05") },
        ctx,
        env("2026-11-03T12:00"),
      ),
    ).toEqual({ _tag: "TimeOverlap" });
  });

  test("InsertBreak opens a break between two adjacent entries", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:30");
    const e2 = interval("e2", "b", "2026-11-03T10:30", "2026-11-03T11:30");
    const ctx = context([
      snapshot(task("a", { status: "started" }), { entries: [e1] }),
      snapshot(task("b", { status: "started" }), { entries: [e2] }),
    ]);
    expect(
      changes(
        {
          _tag: "InsertBreak",
          previousEntryId: "e1",
          next: { _tag: "Entry", entryId: "e2" },
          startMs: at("2026-11-03T10:20"),
          endMs: at("2026-11-03T10:35"),
        },
        ctx,
        env("2026-11-03T12:00"),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: e1, after: interval("e1", "a", "2026-11-03T09:00", "2026-11-03T10:20") },
      { _tag: "UpdateEntry", before: e2, after: interval("e2", "b", "2026-11-03T10:35", "2026-11-03T11:30") },
      { _tag: "InsertDay", row: row("b", TODAY, { kind: "worked", createdAtMs: at("2026-11-03T12:00") }) },
    ]);
  });

  test("SplitEntryWithBreak splits a completed entry or running timer around a break", () => {
    const e1 = interval("e1", "a", "2026-11-03T09:00", "2026-11-03T13:00");
    const ctx1 = context([
      snapshot(task("a", { status: "started" }), { entries: [e1], days: [row("a", TODAY, { kind: "worked" })] }),
    ]);
    expect(
      changes(
        {
          _tag: "SplitEntryWithBreak",
          target: { _tag: "Entry", entryId: "e1" },
          startMs: at("2026-11-03T12:00"),
          endMs: at("2026-11-03T12:30"),
        },
        ctx1,
        env("2026-11-03T14:00"),
      ),
    ).toEqual([
      { _tag: "UpdateEntry", before: e1, after: interval("e1", "a", "2026-11-03T09:00", "2026-11-03T12:00") },
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T12:30", "2026-11-03T13:00") },
    ]);

    const ctx2 = context([
      snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), {
        days: [row("a", TODAY, { kind: "worked" })],
      }),
    ]);
    expect(
      changes(
        {
          _tag: "SplitEntryWithBreak",
          target: { _tag: "Running", taskId: "a" },
          startMs: at("2026-11-03T12:00"),
          endMs: at("2026-11-03T12:30"),
        },
        ctx2,
        env("2026-11-03T13:00"),
      ),
    ).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T09:00", "2026-11-03T12:00") },
      { _tag: "CorrectTimerStart", taskId: "a", from: at("2026-11-03T09:00"), to: at("2026-11-03T12:30") },
    ]);
  });
});

describe("day change", () => {
  test("a timer left running stops at midnight and the task starts the new day in Todo", () => {
    const ctx = context([
      snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-02T23:50") }), {
        days: [row("a", "2026-11-02")],
      }),
    ]);
    expect(changes({ _tag: "DayChange" }, ctx, env("2026-11-03T08:00"))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-02T23:50", "2026-11-03T00:00") },
      {
        _tag: "StopTimer",
        taskId: "a",
        startedAtMs: at("2026-11-02T23:50"),
        atMs: at("2026-11-03T00:00"),
        discarded: false,
        midnight: true,
      },
      { _tag: "InsertDay", row: row("a", TODAY, { kind: "carried", createdAtMs: at("2026-11-03T08:00") }) },
    ]);
  });

  test("after days with the app closed, the timer still ends at the first midnight", () => {
    const ctx = context([
      snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-01T22:00") }), {
        days: [row("a", "2026-11-01")],
      }),
    ]);
    const result = changes({ _tag: "DayChange" }, ctx, env("2026-11-04T09:00"));
    expect(result.filter((c) => c._tag === "InsertEntry")).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-01T22:00", "2026-11-02T00:00") },
    ]);
  });

  test("unfinished tasks reappear today after today's rows; future-only, removed and done tasks do not", () => {
    const ctx = context([
      snapshot(task("a", { status: "started" }), { days: [row("a", "2026-11-02"), row("a", "2026-11-06")] }),
      snapshot(task("e"), { days: [row("e", "2026-11-01", { position: 3000 })] }),
      snapshot(task("b"), { days: [row("b", "2026-11-06")] }),
      snapshot(task("c", { status: "started" }), {
        days: [row("c", "2026-11-01", { kind: "worked" }), row("c", "2026-11-02", { kind: "unplanned" })],
      }),
      snapshot(task("d", { status: "done", doneAtMs: 1, doneDay: "2026-11-02" }), { days: [row("d", "2026-11-02")] }),
      snapshot(task("f"), { days: [row("f", TODAY, { position: 1500 })] }),
    ]);
    expect(changes({ _tag: "DayChange" }, ctx, env("2026-11-03T08:00"))).toEqual([
      { _tag: "InsertDay", row: row("a", TODAY, { kind: "carried", position: 2500, createdAtMs: at("2026-11-03T08:00") }) },
      { _tag: "InsertDay", row: row("e", TODAY, { kind: "carried", position: 3500, createdAtMs: at("2026-11-03T08:00") }) },
    ]);
  });

  test("running the day change twice changes nothing the second time", () => {
    const ctx = context([
      snapshot(task("a", { status: "started" }), { days: [row("a", "2026-11-02"), row("a", TODAY, { kind: "carried" })] }),
    ]);
    expect(changes({ _tag: "DayChange" }, ctx, env("2026-11-03T08:00"))).toEqual([]);
  });
});

describe("the midnight stop before any command", () => {
  // The app has not noticed the new day yet: no DayChange ran since the timer started yesterday.
  const MORNING = "2026-11-03T08:00";
  const midnight = at("2026-11-03T00:00");
  const night = (since = "2026-11-02T22:00") =>
    context([
      snapshot(task("a", { status: "started", runningSinceMs: at(since) }), { days: [row("a", since.slice(0, 10))] }),
      snapshot(task("b", { status: "started" }), { days: [row("b", TODAY, { position: 2000 })] }),
    ]);
  const bookedToMidnight = [
    { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-02T22:00", "2026-11-03T00:00") },
    {
      _tag: "StopTimer",
      taskId: "a",
      startedAtMs: at("2026-11-02T22:00"),
      atMs: midnight,
      discarded: false,
      midnight: true,
    },
  ] as const;

  test("a pause in the morning books the running segment up to midnight, not the night", () => {
    expect(changes({ _tag: "Pause", taskId: "a" }, night(), env(MORNING))).toEqual([...bookedToMidnight]);
  });

  test("finishing in the morning books up to midnight and finishes the task today", () => {
    expect(changes({ _tag: "Finish", taskId: "a" }, night(), env(MORNING))).toEqual([
      ...bookedToMidnight,
      { _tag: "SetStatus", taskId: "a", from: "started", to: "done", doneAtMs: at(MORNING), doneDay: TODAY },
      { _tag: "AppendTransition", taskId: "a", from: "started", to: "done", atMs: at(MORNING), day: TODAY },
      { _tag: "InsertDay", row: row("a", TODAY, { kind: "worked", position: 3000, createdAtMs: at(MORNING) }) },
    ]);
  });

  test("starting another task in the morning books up to midnight, then starts it now", () => {
    expect(changes({ _tag: "Start", taskId: "b" }, night(), env(MORNING))).toEqual([
      ...bookedToMidnight,
      { _tag: "StartTimer", taskId: "b", atMs: at(MORNING) },
    ]);
  });

  test("a command that does not touch the timer stops it at midnight too", () => {
    expect(changes({ _tag: "UpdateTask", taskId: "b", title: "Renamed" }, night(), env(MORNING))).toEqual([
      ...bookedToMidnight,
      {
        _tag: "UpdateTaskContent",
        taskId: "b",
        before: { title: "Task b", description: null, estimateMinutes: null },
        after: { title: "Renamed", description: null, estimateMinutes: null },
        updatedAtMs: at(MORNING),
      },
    ]);
  });

  test("a pause at an earlier time is kept, and throwing the segment away keeps none of it", () => {
    expect(changes({ _tag: "Pause", taskId: "a", atMs: at("2026-11-02T23:00") }, night(), env(MORNING))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-02T22:00", "2026-11-02T23:00") },
      {
        _tag: "StopTimer",
        taskId: "a",
        startedAtMs: at("2026-11-02T22:00"),
        atMs: at("2026-11-02T23:00"),
        discarded: false,
        midnight: false,
      },
    ]);
    const discarded = {
      _tag: "StopTimer",
      taskId: "a",
      startedAtMs: at("2026-11-02T22:00"),
      atMs: at(MORNING),
      discarded: true,
      midnight: false,
    } as const;
    expect(changes({ _tag: "DiscardRunningSegment", taskId: "a" }, night(), env(MORNING))).toEqual([discarded]);
    const ctx = night();
    expect(changes({ _tag: "DeleteTask", taskId: "a" }, ctx, env(MORNING))).toEqual([
      discarded,
      { _tag: "DeleteTask", task: ctx.tasks.get("a")!.task, entries: [], days: [row("a", "2026-11-02")] },
    ]);
  });

  test("the start of a timer that stopped at midnight can no longer be moved", () => {
    expect(rejection({ _tag: "CorrectRunningStart", taskId: "a", atMs: at("2026-11-03T07:30") }, night(), env(MORNING))).toEqual({
      _tag: "NotRunning",
      taskId: "a",
    });
  });

  test("time added in the booked part is refused as an overlap; time in the night is not", () => {
    const add = (from: string, to: string) =>
      ({
        _tag: "AddTimeEntry",
        id: "m1",
        taskId: "b",
        time: { _tag: "Interval", startedAtMs: at(from), endedAtMs: at(to) },
      }) as const;
    expect(rejection(add("2026-11-02T22:30", "2026-11-02T23:00"), night(), env(MORNING))).toEqual({ _tag: "TimeOverlap" });
    expect(changes(add("2026-11-03T01:00", "2026-11-03T02:00"), night(), env(MORNING)).map((c) => c._tag)).toEqual([
      "InsertEntry",
      "StopTimer",
      "InsertEntry",
    ]);
  });

  test("a timer started at or after midnight is left alone; one reaching midnight right now stops there", () => {
    expect(changes({ _tag: "Pause", taskId: "a" }, night("2026-11-03T00:00"), env(MORNING))).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-03T00:00", MORNING) },
      { _tag: "StopTimer", taskId: "a", startedAtMs: midnight, atMs: at(MORNING), discarded: false, midnight: false },
    ]);
    expect(
      changes({ _tag: "UpdateTask", taskId: "b", title: "Renamed" }, night("2026-11-02T23:00"), env("2026-11-03T00:00")).slice(
        0,
        2,
      ),
    ).toEqual([
      { _tag: "InsertEntry", entry: interval("new:0", "a", "2026-11-02T23:00", "2026-11-03T00:00") },
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-02T23:00"), atMs: midnight, discarded: false, midnight: true },
    ]);
  });

  test("on the day summer time ends, the booked part runs to midnight over 25 hours", () => {
    // Zurich leaves summer time on 25 October 2026 at 03:00: 01:00 to midnight is 24 hours.
    expect(changes({ _tag: "Pause", taskId: "a" }, night("2026-10-25T01:00"), env("2026-10-26T08:00"))).toEqual([
      {
        _tag: "InsertEntry",
        entry: {
          id: "new:0",
          taskId: "a",
          day: "2026-10-25",
          startedAtMs: at("2026-10-25T01:00"),
          endedAtMs: at("2026-10-26T00:00"),
          durationMs: minutes(24 * 60),
          source: "timer",
        },
      },
      {
        _tag: "StopTimer",
        taskId: "a",
        startedAtMs: at("2026-10-25T01:00"),
        atMs: at("2026-10-26T00:00"),
        discarded: false,
        midnight: true,
      },
    ]);
  });
});

describe("tasks and labels", () => {
  test("a task is created ready at the end of the backlog, and a retry with the same id is a no-op", () => {
    const ctx = context([], { taskPositions: [{ id: "x", position: 4000 }] });
    expect(changes({ _tag: "CreateTask", id: "a", title: "  Write  " }, ctx, env(NOW))).toEqual([
      { _tag: "InsertTask", task: task("a", { title: "Write", position: 5000, createdAtMs: now, updatedAtMs: now }) },
    ]);
    const existing = context([snapshot(task("a", { title: "Write" }))]);
    expect(changes({ _tag: "CreateTask", id: "a", title: "Write" }, existing, env(NOW))).toEqual([]);
    expect(rejection({ _tag: "CreateTask", id: "a", title: "Other" }, existing, env(NOW))).toEqual({
      _tag: "IdConflict",
      id: "a",
    });
  });

  test("label names are unique regardless of case, also beyond ASCII", () => {
    const ctx = context([], { labels: [{ id: "l1", name: "Ärger", nameKey: "ärger", color: "red" }] });
    expect(rejection({ _tag: "CreateLabel", id: "l2", name: " ÄRGER ", color: "blue" }, ctx, env(NOW))).toEqual({
      _tag: "LabelExists",
      name: "ÄRGER",
    });
  });

  test("a label added by name is created and added to the task's labels, keeping the ones it has", () => {
    const urgent = { id: "l1", name: "Urgent", nameKey: "urgent", color: "red" };
    const ctx = context([snapshot(task("a"), { labelIds: ["l1"] })], { labels: [urgent] });
    expect(
      changes({ _tag: "AddLabelByName", taskId: "a", labelId: "l2", name: " Review ", color: "blue" }, ctx, env(NOW)),
    ).toEqual([
      { _tag: "InsertLabel", label: { id: "l2", name: "Review", nameKey: "review", color: "blue" } },
      { _tag: "SetTaskLabels", taskId: "a", before: ["l1"], after: ["l1", "l2"] },
    ]);
  });

  test("a label added by a name that exists in any case is that label, and one the task has changes nothing", () => {
    const anger = { id: "l1", name: "Ärger", nameKey: "ärger", color: "red" };
    const ctx = context([snapshot(task("a")), snapshot(task("b"), { labelIds: ["l1"] })], { labels: [anger] });
    const add = (taskId: string) =>
      changes({ _tag: "AddLabelByName", taskId, labelId: "new", name: "ÄRGER", color: "blue" }, ctx, env(NOW));
    expect([add("a"), add("b")]).toEqual([[{ _tag: "SetTaskLabels", taskId: "a", before: [], after: ["l1"] }], []]);
  });

  test("deleting the running task discards its segment and lists what goes with it", () => {
    const entry = interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00");
    const t = task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") });
    const ctx = context([snapshot(t, { days: [row("a", TODAY)], entries: [entry] })]);
    expect(changes({ _tag: "DeleteTask", taskId: "a" }, ctx, env(NOW))).toEqual([
      { _tag: "StopTimer", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: now, discarded: true, midnight: false },
      { _tag: "DeleteTask", task: t, entries: [entry], days: [row("a", TODAY)] },
    ]);
  });
});

describe("work schedule", () => {
  const version = (effectiveFrom: string, dayMinutes: number) => ({
    effectiveFrom,
    monMinutes: dayMinutes,
    tueMinutes: dayMinutes,
    wedMinutes: dayMinutes,
    thuMinutes: dayMinutes,
    friMinutes: dayMinutes,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes: 45,
    startMinutes: null,
    breakStartMinutes: null,
    fullTimeMinutes: null,
  });

  test("a version is added, replaced when one starts the same day, and left alone when nothing differs", () => {
    const saved = version("2027-01-04", 504);
    const ctx = context([], { workSchedules: [version("1970-01-01", 480), saved] });
    expect([
      changes({ _tag: "SetWorkSchedule", schedule: version("2027-06-01", 432) }, ctx, env(NOW)),
      changes({ _tag: "SetWorkSchedule", schedule: version("2027-01-04", 432) }, ctx, env(NOW)),
      changes({ _tag: "SetWorkSchedule", schedule: { ...saved } }, ctx, env(NOW)),
      // The same hours, now as a share of a full-time week.
      changes({ _tag: "SetWorkSchedule", schedule: { ...saved, fullTimeMinutes: 2520 } }, ctx, env(NOW)),
    ]).toEqual([
      [{ _tag: "PutWorkSchedule", before: null, after: version("2027-06-01", 432) }],
      [{ _tag: "PutWorkSchedule", before: saved, after: version("2027-01-04", 432) }],
      [],
      [{ _tag: "PutWorkSchedule", before: saved, after: { ...saved, fullTimeMinutes: 2520 } }],
    ]);
  });

  test("a first change that starts later keeps the default for the days before it", () => {
    const later = version("2027-01-04", 432);
    const fromStart = version("1970-01-01", 504);
    expect([
      changes({ _tag: "SetWorkSchedule", schedule: later }, context([]), env(NOW)),
      changes({ _tag: "SetWorkSchedule", schedule: fromStart }, context([]), env(NOW)),
    ]).toEqual([
      [
        { _tag: "PutWorkSchedule", before: null, after: DEFAULT_WORK_SCHEDULE },
        { _tag: "PutWorkSchedule", before: null, after: later },
      ],
      [{ _tag: "PutWorkSchedule", before: null, after: fromStart }],
    ]);
  });

  test("a version whose break would start before the day does is refused", () => {
    const schedule = { ...version("1970-01-01", 504), startMinutes: 480, breakStartMinutes: 420 };
    expect(rejection({ _tag: "SetWorkSchedule", schedule }, context([]), env(NOW))).toEqual({
      _tag: "InvalidSchedule",
      message: "The break starts before the day does.",
    });
  });

  test("deleting removes the version starting that day only", () => {
    const ctx = context([], { workSchedules: [version("1970-01-01", 480), version("2027-01-04", 504)] });
    expect([
      changes({ _tag: "DeleteWorkSchedule", effectiveFrom: "2027-01-04" }, ctx, env(NOW)),
      changes({ _tag: "DeleteWorkSchedule", effectiveFrom: "2027-01-05" }, ctx, env(NOW)),
    ]).toEqual([[{ _tag: "DeleteWorkSchedule", schedule: version("2027-01-04", 504) }], []]);
  });
});

describe("time off", () => {
  const entry = (sourceId: string, startDay: string, parts: Partial<TimeOffEntry> = {}): TimeOffEntry => ({
    sourceId,
    startDay,
    endDay: startDay,
    portion: "full",
    minutes: null,
    weekends: "skip",
    kind: "Vacation",
    note: null,
    ...parts,
  });
  const saved = (source: string, e: TimeOffEntry): TimeOff => ({ source, ...e });
  const replace = (entries: ReadonlyArray<TimeOffEntry>, from = "2026-11-01", to = "2026-11-30") =>
    ({ _tag: "ReplaceTimeOff", source: "everhour", from, to, entries }) as const;

  test("an entry is added, updated under its id when it changed, and left alone when it did not", () => {
    const same = entry("1", "2026-11-10");
    const moved = entry("2", "2026-11-12");
    const ctx = context([], { timeOff: [saved("everhour", same), saved("everhour", moved)] });
    expect(
      changes(
        replace([
          same,
          { ...moved, startDay: "2026-11-19", endDay: "2026-11-20" },
          entry("3", "2026-11-27", { portion: "half" }),
        ]),
        ctx,
        env(NOW),
      ),
    ).toEqual([
      {
        _tag: "PutTimeOff",
        before: saved("everhour", moved),
        after: saved("everhour", { ...moved, startDay: "2026-11-19", endDay: "2026-11-20" }),
      },
      { _tag: "PutTimeOff", before: null, after: saved("everhour", entry("3", "2026-11-27", { portion: "half" })) },
    ]);
  });

  test("an entry the source no longer has is removed, but only in the range asked about and only its own", () => {
    const cancelled = saved("everhour", entry("1", "2026-11-10"));
    const reachingIn = saved("everhour", entry("2", "2026-10-29", { endDay: "2026-11-02" }));
    const before = saved("everhour", entry("3", "2026-10-30"));
    const after = saved("everhour", entry("4", "2026-12-01"));
    const others = saved("calendar", entry("1", "2026-11-10"));
    const ctx = context([], { timeOff: [cancelled, reachingIn, before, after, others] });
    expect(changes(replace([]), ctx, env(NOW))).toEqual([
      { _tag: "DeleteTimeOff", timeOff: cancelled },
      { _tag: "DeleteTimeOff", timeOff: reachingIn },
    ]);
  });

  test("an entry saved outside the range that comes back inside it is moved, not added twice", () => {
    const old = saved("everhour", entry("1", "2026-10-05"));
    const ctx = context([], { timeOff: [old] });
    expect(changes(replace([entry("1", "2026-11-05")]), ctx, env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: old, after: saved("everhour", entry("1", "2026-11-05")) },
    ]);
  });

  test("an entry moved under a new id replaces the old one", () => {
    const old = saved("everhour", entry("1", "2026-11-10"));
    const ctx = context([], { timeOff: [old] });
    expect(changes(replace([entry("9", "2026-11-17")]), ctx, env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: null, after: saved("everhour", entry("9", "2026-11-17")) },
      { _tag: "DeleteTimeOff", timeOff: old },
    ]);
  });

  test("entries that do not fit together, the same id twice and a reversed range are refused", () => {
    expect([
      rejection(replace([entry("1", "2026-11-10", { portion: "hours" })]), context([]), env(NOW)),
      rejection(replace([entry("1", "2026-11-10"), entry("1", "2026-11-11")]), context([]), env(NOW)),
      rejection(replace([], "2026-11-30", "2026-11-01"), context([]), env(NOW)),
    ]).toEqual([
      { _tag: "InvalidTimeOff", message: "Time off 1 is by the hour but has no minutes." },
      { _tag: "InvalidTimeOff", message: "Time off 1 is listed twice." },
      { _tag: "InvalidTimeOff", message: "The range ends before it starts." },
    ]);
  });
});

describe("time off entered by the user", () => {
  const own = (id: string, startDay: string, parts: Partial<TimeOff> = {}): TimeOff => ({
    source: OWN_TIME_OFF,
    sourceId: id,
    startDay,
    endDay: startDay,
    portion: "full",
    minutes: null,
    weekends: "include",
    kind: "Vacation",
    note: null,
    ...parts,
  });
  const save = (id: string, startDay: string, parts: Partial<Omit<typeof SaveTimeOffCommand.Type, "_tag" | "id">> = {}) =>
    ({
      _tag: "SaveTimeOff",
      id,
      startDay,
      endDay: startDay,
      portion: "full",
      minutes: null,
      kind: "Vacation",
      ...parts,
    }) as const;
  const everhourEntry: TimeOff = { ...own("e1", "2026-11-10"), source: "everhour", weekends: "skip" };

  test("a new entry is saved under the user's source, counting every day of its range by the schedule", () => {
    expect(changes(save("t1", "2026-11-06", { endDay: "2026-11-09" }), context([]), env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: null, after: own("t1", "2026-11-06", { endDay: "2026-11-09" }) },
    ]);
  });

  test("a day in the past is allowed: the balance counts through yesterday", () => {
    expect(changes(save("t1", "2025-12-25"), context([]), env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: null, after: own("t1", "2025-12-25") },
    ]);
  });

  test("a changed entry replaces the saved one under its id; the same one again writes nothing", () => {
    const saved = own("t1", "2026-11-10");
    const ctx = context([], { timeOff: [saved] });
    expect([
      changes(save("t1", "2026-11-10", { portion: "hours", minutes: 120, kind: "  Doctor  " }), ctx, env(NOW)),
      changes(save("t1", "2026-11-10"), ctx, env(NOW)),
    ]).toEqual([
      [{ _tag: "PutTimeOff", before: saved, after: own("t1", "2026-11-10", { portion: "hours", minutes: 120, kind: "Doctor" }) }],
      [],
    ]);
  });

  test("an entry without a name is called time off", () => {
    expect(changes(save("t1", "2026-11-10", { kind: "   " }), context([]), env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: null, after: own("t1", "2026-11-10", { kind: "Time off" }) },
    ]);
  });

  test("a range ending before it starts, and minutes that do not match the portion, are refused", () => {
    expect([
      rejection(save("t1", "2026-11-10", { endDay: "2026-11-09" }), context([]), env(NOW)),
      rejection(save("t1", "2026-11-10", { portion: "hours" }), context([]), env(NOW)),
      rejection(save("t1", "2026-11-10", { portion: "half", minutes: 60 }), context([]), env(NOW)),
    ]).toEqual([
      { _tag: "InvalidTimeOff", message: "The last day is before the first." },
      { _tag: "InvalidTimeOff", message: "Enter the hours off." },
      { _tag: "InvalidTimeOff", message: "Only time off by the hour has hours." },
    ]);
  });

  test("an entry on a day an integration already has time off is saved beside it; both count, up to the day's hours", () => {
    const ctx = context([], { timeOff: [everhourEntry] });
    expect(changes(save("e1", "2026-11-10", { portion: "half" }), ctx, env(NOW))).toEqual([
      { _tag: "PutTimeOff", before: null, after: own("e1", "2026-11-10", { portion: "half" }) },
    ]);
  });

  test("deleting removes the user's entry, and never an integration's with the same id", () => {
    const mine = own("t1", "2026-11-10");
    const ctx = context([], { timeOff: [mine, everhourEntry] });
    expect([
      changes({ _tag: "DeleteTimeOff", id: "t1" }, ctx, env(NOW)),
      changes({ _tag: "DeleteTimeOff", id: "e1" }, ctx, env(NOW)),
    ]).toEqual([[{ _tag: "DeleteTimeOff", timeOff: mine }], []]);
  });

  test("an integration's replace leaves the user's entries in its range alone, and may not replace them itself", () => {
    const mine = own("t1", "2026-11-10");
    const ctx = context([], { timeOff: [mine, everhourEntry] });
    const everhourOrigin = { _tag: "Integration", integrationId: "everhour" } as const;
    expect([
      changes(
        { _tag: "ReplaceTimeOff", source: "everhour", from: "2026-11-01", to: "2026-11-30", entries: [] },
        ctx,
        env(NOW, everhourOrigin),
      ),
      rejection(
        { _tag: "ReplaceTimeOff", source: OWN_TIME_OFF, from: "2026-11-01", to: "2026-11-30", entries: [] },
        ctx,
        env(NOW, everhourOrigin),
      ),
    ]).toEqual([
      [{ _tag: "DeleteTimeOff", timeOff: everhourEntry }],
      { _tag: "InvalidTimeOff", message: "Time off entered in linday is not replaced by a source." },
    ]);
  });
});

describe("balance", () => {
  const start = { firstDay: "2026-05-04", openingMinutes: 0, note: null };
  const correction = { id: "c1", day: "2026-12-31", minutes: -1200, note: "Paid out" };

  test("setting the start saves it, a different one replaces it, the same one writes nothing", () => {
    const known = { firstDay: "2026-11-01", openingMinutes: 1110, note: "HR statement" };
    expect([
      changes({ _tag: "SetBalanceStart", start }, context([]), env(NOW)),
      changes({ _tag: "SetBalanceStart", start: known }, context([], { balanceStart: start }), env(NOW)),
      changes({ _tag: "SetBalanceStart", start: { ...start } }, context([], { balanceStart: start }), env(NOW)),
    ]).toEqual([
      [{ _tag: "PutBalanceStart", before: null, after: start }],
      [{ _tag: "PutBalanceStart", before: start, after: known }],
      [],
    ]);
  });

  test("clearing the start deletes it, and does nothing when none is saved", () => {
    expect([
      changes({ _tag: "SetBalanceStart", start: null }, context([], { balanceStart: start }), env(NOW)),
      changes({ _tag: "SetBalanceStart", start: null }, context([]), env(NOW)),
    ]).toEqual([[{ _tag: "DeleteBalanceStart", start }], []]);
  });

  test("a correction is saved under its id, replaced when it changed and left alone when it did not", () => {
    const ctx = context([], { balanceCorrections: [correction] });
    const edited = { ...correction, minutes: -600 };
    expect([
      changes({ _tag: "SaveBalanceCorrection", correction: { ...correction, id: "c2" } }, ctx, env(NOW)),
      changes({ _tag: "SaveBalanceCorrection", correction: edited }, ctx, env(NOW)),
      changes({ _tag: "SaveBalanceCorrection", correction: { ...correction } }, ctx, env(NOW)),
    ]).toEqual([
      [{ _tag: "PutBalanceCorrection", before: null, after: { ...correction, id: "c2" } }],
      [{ _tag: "PutBalanceCorrection", before: correction, after: edited }],
      [],
    ]);
  });

  test("a correction of no hours is refused", () => {
    expect(
      rejection({ _tag: "SaveBalanceCorrection", correction: { ...correction, minutes: 0 } }, context([]), env(NOW)),
    ).toEqual({
      _tag: "InvalidBalance",
      message: "A correction needs hours to add or take off.",
    });
  });

  test("deleting a correction removes that one only", () => {
    const other = { ...correction, id: "c2" };
    const ctx = context([], { balanceCorrections: [correction, other] });
    expect([
      changes({ _tag: "DeleteBalanceCorrection", id: "c2" }, ctx, env(NOW)),
      changes({ _tag: "DeleteBalanceCorrection", id: "c3" }, ctx, env(NOW)),
    ]).toEqual([[{ _tag: "DeleteBalanceCorrection", correction: other }], []]);
  });

  test("a day said to be right is saved once, and taking it back removes it", () => {
    const ctx = context([], { checkedDays: ["2026-11-06"] });
    expect([
      changes({ _tag: "SetDayChecked", day: "2026-11-05", checked: true }, ctx, env(NOW)),
      changes({ _tag: "SetDayChecked", day: "2026-11-06", checked: true }, ctx, env(NOW)),
      changes({ _tag: "SetDayChecked", day: "2026-11-06", checked: false }, ctx, env(NOW)),
      changes({ _tag: "SetDayChecked", day: "2026-11-05", checked: false }, ctx, env(NOW)),
    ]).toEqual([[{ _tag: "InsertCheckedDay", day: "2026-11-05" }], [], [{ _tag: "DeleteCheckedDay", day: "2026-11-06" }], []]);
  });
});

describe("booked tasks", () => {
  const everhourOrigin = { _tag: "Integration", integrationId: "everhour" } as const;

  test("a booked task worked on yesterday is not carried to today; a listed one beside it is", () => {
    const yesterday = "2026-11-02";
    const ctx = context([
      snapshot(task("planning", { status: "started", presence: "booked" }), {
        days: [row("planning", yesterday, { kind: "worked" })],
      }),
      snapshot(task("issue", { status: "started" }), { days: [row("issue", yesterday, { kind: "worked", position: 2000 })] }),
    ]);
    expect(changes({ _tag: "DayChange" }, ctx, env("2026-11-03T08:00"))).toEqual([
      { _tag: "InsertDay", row: row("issue", TODAY, { kind: "carried", createdAtMs: at("2026-11-03T08:00") }) },
    ]);
  });

  test("only an integration creates a booked task", () => {
    const created = changes(
      { _tag: "CreateTask", id: "everhour:ev1", title: "Planning [WEB-2]", presence: "booked" },
      context([]),
      env(NOW, everhourOrigin),
    );
    expect([
      created.map((change) => (change._tag === "InsertTask" ? change.task.presence : change._tag)),
      rejection({ _tag: "CreateTask", id: "x", title: "Mine", presence: "booked" }, context([]), env(NOW)),
      changes({ _tag: "CreateTask", id: "y", title: "Mine" }, context([]), env(NOW)).map((change) =>
        change._tag === "InsertTask" ? change.task.presence : change._tag,
      ),
    ]).toEqual([["booked"], { _tag: "IntegrationOnly" }, ["listed"]]);
  });

  test("only an integration moves a task into the list or out of it, and nothing is written when it is there already", () => {
    const booked = context([snapshot(task("a", { presence: "booked" }))]);
    expect([
      rejection({ _tag: "SetPresence", taskId: "a", presence: "listed" }, booked, env(NOW)),
      changes({ _tag: "SetPresence", taskId: "a", presence: "listed" }, booked, env(NOW, everhourOrigin)),
      changes({ _tag: "SetPresence", taskId: "a", presence: "booked" }, booked, env(NOW, everhourOrigin)),
    ]).toEqual([{ _tag: "IntegrationOnly" }, [{ _tag: "SetTaskPresence", taskId: "a", from: "booked", to: "listed" }], []]);
  });
});

describe("a day an integration's time left", () => {
  const everhourOrigin = { _tag: "Integration", integrationId: "everhour" } as const;
  const OLD = "2026-06-01";
  const clear = (taskId: string, day = OLD) => ({ _tag: "ClearWorkedDay", taskId, day }) as const;

  test("a worked row without time there goes; rows with time, a plan, a status change or the done day stay", () => {
    const ctx = context([
      snapshot(task("gone", { status: "started" }), { days: [row("gone", OLD, { kind: "worked" })] }),
      snapshot(task("timed", { status: "started" }), {
        days: [row("timed", OLD, { kind: "worked" })],
        entries: [interval("e1", "timed", `${OLD}T09:00`, `${OLD}T10:00`)],
      }),
      snapshot(task("planned", { status: "started" }), { days: [row("planned", OLD)] }),
      snapshot(task("moved", { status: "started" }), { days: [row("moved", OLD, { kind: "worked" })], transitionDays: [OLD] }),
      snapshot(task("finished", { status: "done", doneAtMs: at(`${OLD}T18:00`), doneDay: OLD }), {
        days: [row("finished", OLD, { kind: "worked" })],
      }),
      snapshot(task("elsewhere", { status: "started" })),
    ]);
    const e = env(NOW, everhourOrigin);
    expect(["gone", "timed", "planned", "moved", "finished", "elsewhere"].map((id) => changes(clear(id), ctx, e))).toEqual([
      [{ _tag: "DeleteDay", row: row("gone", OLD, { kind: "worked" }) }],
      [],
      [],
      [],
      [],
      [],
    ]);
  });

  test("the user cannot clear a day: their rows are a record", () => {
    const ctx = context([snapshot(task("a", { status: "started" }), { days: [row("a", OLD, { kind: "worked" })] })]);
    expect(rejection(clear("a"), ctx, env(NOW))).toEqual({ _tag: "IntegrationOnly" });
  });
});
