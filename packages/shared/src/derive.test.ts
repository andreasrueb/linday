import { expect, test } from "bun:test";
import { boardColumn, pausedMs, pausesOf, runningMsOn, statusOnDay } from "./derive";
import { at, minutes, zone } from "./fixtures";

test("a running segment counts on each day it covers, up to now", () => {
  const since = at("2026-11-02T23:30");
  const now = at("2026-11-03T00:45");
  expect([
    runningMsOn(since, "2026-11-02", now, zone),
    runningMsOn(since, "2026-11-03", now, zone),
    runningMsOn(since, "2026-11-04", now, zone),
    runningMsOn(null, "2026-11-03", now, zone),
  ]).toEqual([minutes(30), minutes(45), 0, 0]);
});

test("a past board shows the status at the end of that day; today shows the current one", () => {
  const finishedLater = { status: "done", statusAsOfDay: "started", trackedOnDayMs: minutes(30) } as const;
  const backfilled = { status: "done", statusAsOfDay: "ready", trackedOnDayMs: minutes(30) } as const;
  const reopened = { status: "started", statusAsOfDay: "done", trackedOnDayMs: 0 } as const;
  expect([
    statusOnDay(finishedLater, "2026-11-02", "2026-11-03"),
    statusOnDay(finishedLater, "2026-11-03", "2026-11-03"),
    statusOnDay(backfilled, "2026-11-02", "2026-11-03"),
    statusOnDay(reopened, "2026-11-02", "2026-11-03"),
  ]).toEqual(["started", "done", "started", "done"]);
});

test("only today's board shows the running task in progress", () => {
  expect([
    boardColumn("started", true, "2026-11-03", "2026-11-03"),
    boardColumn("started", true, "2026-11-04", "2026-11-03"),
    boardColumn("started", false, "2026-11-03", "2026-11-03"),
    boardColumn("done", false, "2026-11-02", "2026-11-03"),
  ]).toEqual(["inProgress", "todo", "todo", "done"]);
});

test("the pauses of a day are the gaps between its work; overlapping and touching work leaves none", () => {
  const span = (from: string, to: string) => ({
    startedAtMs: at(`2026-11-24T${from}`),
    endedAtMs: at(`2026-11-24T${to}`),
  });
  // Given out of order, with one stretch inside another and two that touch.
  const work = [span("13:00", "15:00"), span("08:00", "10:00"), span("08:30", "09:00"), span("10:00", "12:00")];
  expect([
    pausesOf(work),
    pausesOf(work, at("2026-11-24T15:20")),
    pausesOf([], at("2026-11-24T15:20")),
    // A timer still running reaches to now: nothing is in progress but work.
    pausesOf([span("08:00", "09:00")], at("2026-11-24T09:00")),
  ]).toEqual([[span("12:00", "13:00")], [span("12:00", "13:00"), span("15:00", "15:20")], [], []]);
  expect([pausedMs(work), pausedMs(work, at("2026-11-24T15:20"))]).toEqual([minutes(60), minutes(80)]);
});
