import { expect, test } from "bun:test";
import { type EverhourTimer, mondayOf, needsYouCount, pillOf, runningSeconds, weekDays } from "./status";

const idle: EverhourTimer = { _tag: "Idle" };
const running: EverhourTimer = {
  _tag: "Running",
  taskId: "a",
  title: "Issue",
  everhourTaskName: "Issue [WEB-2]",
  sinceMs: 1_000_000,
  day: "2026-11-12",
};
const quiet = { lastError: null, reachable: true, needsYou: 0, toSendS: 0, timer: idle };

test("the pill shows the most urgent state: unreachable, a problem, decisions, sending, in sync", () => {
  const stale = "Everhour is not available (503).";
  expect([
    pillOf({ ...quiet, reachable: false, lastError: stale, needsYou: 2, toSendS: 900 }),
    pillOf({ ...quiet, lastError: "Everhour did not accept the API key.", needsYou: 2, toSendS: 900 }),
    pillOf({ ...quiet, needsYou: 2, toSendS: 900 }),
    pillOf({ ...quiet, toSendS: 900 }),
    pillOf({ ...quiet, timer: { _tag: "Starting", taskId: "a", title: "Issue" } }),
    pillOf({ ...quiet, timer: { _tag: "Stopping" } }),
    pillOf({ ...quiet, timer: running }),
  ]).toEqual([
    { _tag: "Offline", toSendS: 900 },
    { _tag: "Problem", message: "Everhour did not accept the API key." },
    { _tag: "NeedsYou", count: 2 },
    { _tag: "Sending", toSendS: 900 },
    { _tag: "Sending", toSendS: 0 },
    { _tag: "Sending", toSendS: 0 },
    { _tag: "InSync" },
  ]);
});

test("a week starts on Monday, also seen from a Sunday and across the new year", () => {
  expect([mondayOf("2026-11-09"), mondayOf("2026-11-12"), mondayOf("2026-11-15"), mondayOf("2027-01-01")]).toEqual([
    "2026-11-09",
    "2026-11-09",
    "2026-11-09",
    "2026-12-28",
  ]);
});

test("the week lists Monday to Friday, and a weekend day only with time or when it is today", () => {
  const totals = new Map([
    ["2026-11-10", 3_600],
    ["2026-11-14", 1_200],
  ]);
  const days = (today: string, seconds: ReadonlyMap<string, number>) =>
    weekDays(today, seconds, new Set(["2026-11-10"])).map((day) => `${day.day} ${day.seconds}${day.flagged ? " !" : ""}`);
  expect({ thursday: days("2026-11-12", totals), sunday: days("2026-11-15", new Map()) }).toEqual({
    thursday: ["2026-11-09 0", "2026-11-10 3600 !", "2026-11-11 0", "2026-11-12 0", "2026-11-13 0", "2026-11-14 1200"],
    sunday: ["2026-11-09 0", "2026-11-10 0 !", "2026-11-11 0", "2026-11-12 0", "2026-11-13 0", "2026-11-15 0"],
  });
});

test("a running Everhour timer counts for the day it books to, from Everhour's start", () => {
  expect({
    itsDay: runningSeconds(running, "2026-11-12", 1_000_000 + 90_500),
    anotherDay: runningSeconds(running, "2026-11-13", 1_000_000 + 90_500),
    notRunning: runningSeconds({ _tag: "Starting", taskId: "a", title: "Issue" }, "2026-11-12", 1_090_500),
  }).toEqual({ itsDay: 90, anotherDay: 0, notRunning: 0 });
});

test("a timer on a task without an Everhour task needs the user, once", () => {
  const unmatched: EverhourTimer = { _tag: "LindayOnly", taskId: "m", title: "Meeting", why: "unmatched" };
  const skipped: EverhourTimer = { ...unmatched, why: "skipped" };
  const attention = { refused: [{}], unmatched: [{ taskId: "m" }] };
  expect({
    nothing: needsYouCount({ refused: [], unmatched: [] }, running),
    timerOnly: needsYouCount({ refused: [], unmatched: [] }, unmatched),
    skipped: needsYouCount({ refused: [], unmatched: [] }, skipped),
    alreadyWaiting: needsYouCount(attention, unmatched),
    otherTask: needsYouCount({ refused: [{}], unmatched: [{ taskId: "x" }] }, unmatched),
  }).toEqual({ nothing: 0, timerOnly: 1, skipped: 0, alreadyWaiting: 2, otherTask: 3 });
});
