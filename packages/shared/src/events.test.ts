import { expect, test } from "bun:test";
import { eventsOf } from "./events";
import { at, changes, context, env, interval, minutes, row, snapshot, task } from "./fixtures";

const NOW = "2026-11-03T10:00";

test("switching tasks reports the stopped timer, the status change and the started timer", () => {
  const ctx = context([
    snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), { days: [row("a", "2026-11-03")] }),
    snapshot(task("b"), { days: [row("b", "2026-11-03", { position: 2000 })] }),
  ]);
  expect(eventsOf(changes({ _tag: "Start", taskId: "b" }, ctx, env(NOW)))).toEqual([
    { _tag: "TimeEntryAdded", entryId: "new:0", taskId: "a", time: { day: "2026-11-03", durationMs: minutes(60) } },
    { _tag: "TimerStopped", taskId: "a", startedAtMs: at("2026-11-03T09:00"), atMs: at(NOW), midnight: false },
    { _tag: "TaskStatusChanged", taskId: "b", from: "ready", to: "started" },
    { _tag: "TimerStarted", taskId: "b", atMs: at(NOW) },
  ]);
});

test("time over midnight is reported once per day", () => {
  const ctx = context([snapshot(task("a", { status: "started" }))]);
  const add = {
    _tag: "AddTimeEntry",
    id: "m1",
    taskId: "a",
    time: { _tag: "Interval", startedAtMs: at("2026-11-02T23:50"), endedAtMs: at("2026-11-03T00:20") },
  } as const;
  expect(eventsOf(changes(add, ctx, env(NOW)))).toEqual([
    { _tag: "TimeEntryAdded", entryId: "m1", taskId: "a", time: { day: "2026-11-02", durationMs: minutes(10) } },
    { _tag: "TimeEntryAdded", entryId: "m1:1", taskId: "a", time: { day: "2026-11-03", durationMs: minutes(20) } },
  ]);
});

test("an entry moved to another day names both days", () => {
  const entry = interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00");
  const ctx = context([snapshot(task("a", { status: "started" }), { days: [row("a", "2026-11-01")], entries: [entry] })]);
  const edit = {
    _tag: "EditTimeEntry",
    entryId: "e1",
    time: { _tag: "Interval", startedAtMs: at("2026-11-01T09:00"), endedAtMs: at("2026-11-01T09:30") },
  } as const;
  expect(eventsOf(changes(edit, ctx, env(NOW)))).toEqual([
    {
      _tag: "TimeEntryChanged",
      entryId: "e1",
      taskId: "a",
      before: { day: "2026-11-02", durationMs: minutes(60) },
      after: { day: "2026-11-01", durationMs: minutes(30) },
    },
  ]);
});

test("deleting a task reports the time it removed per day and the discarded running segment", () => {
  const ctx = context([
    snapshot(task("a", { status: "started", runningSinceMs: at("2026-11-03T09:00") }), {
      entries: [
        interval("e1", "a", "2026-11-02T09:00", "2026-11-02T10:00"),
        interval("e2", "a", "2026-11-02T11:00", "2026-11-02T11:30"),
        interval("e3", "a", "2026-11-01T09:00", "2026-11-01T09:15"),
      ],
    }),
  ]);
  expect(eventsOf(changes({ _tag: "DeleteTask", taskId: "a" }, ctx, env(NOW)))).toEqual([
    { _tag: "TimerDiscarded", taskId: "a", startedAtMs: at("2026-11-03T09:00") },
    {
      _tag: "TaskDeleted",
      taskId: "a",
      removedTimeByDay: { "2026-11-02": minutes(90), "2026-11-01": minutes(15) },
    },
  ]);
});

test("planning, rescheduling and finishing report planned and unplanned days, not carried or worked rows", () => {
  const ctx = context([snapshot(task("a"), { days: [row("a", "2026-11-04"), row("a", "2026-11-05", { kind: "worked" })] })]);
  expect(eventsOf(changes({ _tag: "Reschedule", taskId: "a", from: "2026-11-04", to: "2026-11-06" }, ctx, env(NOW)))).toEqual([
    { _tag: "DayPlanned", taskId: "a", day: "2026-11-06" },
    { _tag: "DayUnplanned", taskId: "a", day: "2026-11-04" },
  ]);
  expect(
    eventsOf(changes({ _tag: "DayChange" }, context([snapshot(task("b"), { days: [row("b", "2026-11-02")] })]), env(NOW))),
  ).toEqual([]);
});
