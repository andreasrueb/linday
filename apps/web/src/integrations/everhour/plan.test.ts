import { expect, test } from "bun:test";
import type { DomainEvent } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import {
  changedDays,
  correctionFor,
  everhourStamp,
  type HistoryEntry,
  keyOfTaskName,
  localSeconds,
  matchByKey,
  parseEverhourStamp,
  pendingOutcome,
  runBookedSeconds,
  runEntries,
} from "./plan";

test("the Linear key is the last bracket of the name, a sub-issue's own key first", () => {
  expect(
    [
      "Color palette as theme variables [WEB-208]",
      "Set up the content model: pages, media, users, tags [WEB-24 > WEB-21]",
      "Standup [OPS-7]",
      "Office printer setup [OPS-71 > OPS-70]",
      "Planning",
      "[WEB-6] key in front only",
      "Lowercase [web-6]",
    ].map(keyOfTaskName),
  ).toEqual(["WEB-208", "WEB-24", "OPS-7", "OPS-71", null, null, null]);
});

test("a key matches only the task ending in exactly that key, preferring open ones", () => {
  const found = [
    { id: "ev:241", name: "Dark mode toggle [WEB-241]", open: true },
    { id: "ev:24", name: "Content model [WEB-24 > WEB-21]", open: false },
    { id: "ev:213", name: "Something [WEB-213]", open: true },
  ];
  expect(matchByKey("WEB-24", found)).toEqual({ _tag: "Found", task: found[1]! });
  expect(matchByKey("WEB-2", found)).toEqual({ _tag: "Missing" });
  const reopened = { id: "ev:24b", name: "Set up the content model again [WEB-24]", open: true };
  expect(matchByKey("WEB-24", [...found, reopened])).toEqual({ _tag: "Found", task: reopened });
  const twin = { id: "ev:24c", name: "Copy [WEB-24]", open: true };
  expect(matchByKey("WEB-24", [...found, reopened, twin])).toEqual({ _tag: "Ambiguous", tasks: [reopened, twin] });
});

test("an entry counts in whole minutes rounded up, and corrections under a minute are not sent", () => {
  expect([localSeconds(0), localSeconds(60_000), localSeconds(60_001), localSeconds(1_820_000)]).toEqual([0, 60, 120, 1_860]);
  expect([correctionFor(1_800, 1_741), correctionFor(1_800, 1_740), correctionFor(1_740, 1_800), correctionFor(0, 59)]).toEqual([
    0, 60, -60, 0,
  ]);
});

let nextEntryId = 100;
const entry = (action: string, time: number, createdAt: string, createdBy = 7): HistoryEntry => ({
  id: nextEntryId++,
  action,
  time,
  createdAt,
  createdBy,
});

test("a run's booking is the user's timer entries after the record's state at its start", () => {
  const history = [
    entry("TIMER", 600, "2026-11-12 08:00:00"),
    entry("TIMER", 1_200, "2026-11-12 09:00:00"), // the run this one replaced, booked as it started
    entry("EDIT", -120, "2026-11-12 09:30:00"),
    entry("TIMER", 900, "2026-11-12 09:40:00", 8), // a colleague's timer on the same task
    entry("TIMER", 60, "2026-11-12 09:00:00"), // this run, stopped within its first second
  ];
  const afterStart = history[1]!.id;
  expect(runEntries(history, { afterId: afterStart, startedAt: "2026-11-12 09:00:00" }, 7)).toEqual([history[4]!]);
  // Without the id, the start time decides, and a run within its first second is missed.
  expect(runEntries(history, { afterId: null, startedAt: "2026-11-12 09:00:00" }, 7)).toEqual([]);
});

test("a lost correction counts as arrived only when the history leaves no doubt", () => {
  const manual = entry("ADD", 1_800, "2026-11-12 09:58:00"); // the user's own, by hand, before linday's
  const ours = entry("ADD", 1_800, "2026-11-12 10:00:00");
  const timer = entry("TIMER", 600, "2026-11-12 10:05:00");
  const pending = { deltaS: 1_800, since: "2026-11-12 09:55:00", after: manual.id };
  expect([
    pendingOutcome([manual, ours, timer], pending, 7),
    // Only the manual entry: linday's never arrived, though it is the same amount.
    pendingOutcome([manual, timer], pending, 7),
    // Another amount, or two changes since: it cannot be told.
    pendingOutcome([manual, entry("ADD", 1_200, "2026-11-12 10:00:00")], pending, 7),
    pendingOutcome([manual, ours, entry("EDIT", -600, "2026-11-12 10:30:00")], pending, 7),
    // A colleague's change is not the user's.
    pendingOutcome([manual, entry("ADD", 1_800, "2026-11-12 10:00:00", 8)], pending, 7),
    // An answer without history says nothing either way.
    pendingOutcome(null, pending, 7),
    // A correction sent before linday noted the history id: the time bounds it,
    // and the manual entry within that window makes it uncertain.
    pendingOutcome([manual, ours], { ...pending, after: null }, 7),
    pendingOutcome([manual], { ...pending, since: "2026-11-12 09:59:00", after: null }, 7),
  ]).toEqual(["arrived", "missing", "unknown", "unknown", "missing", "unknown", "unknown", "missing"]);
});

test("Everhour stamps are UTC and round-trip", () => {
  const ms = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-12T16:16:19Z"));
  expect(everhourStamp(ms)).toBe("2026-11-12 16:16:19");
  expect(parseEverhourStamp("2026-11-12 16:16:19")).toBe(ms);
  expect(parseEverhourStamp("not a date")).toBe(null);
});

test("changed days include both days of a moved entry and every day of a deleted task", () => {
  const events: DomainEvent[] = [
    { _tag: "TimeEntryAdded", entryId: "e1", taskId: "a", time: { day: "2026-11-10", durationMs: 60_000 } },
    {
      _tag: "TimeEntryChanged",
      entryId: "e2",
      taskId: "a",
      before: { day: "2026-11-10", durationMs: 60_000 },
      after: { day: "2026-11-11", durationMs: 60_000 },
    },
    { _tag: "TaskDeleted", taskId: "b", removedTimeByDay: { "2026-11-09": 60_000, "2026-11-10": 30_000 } },
    { _tag: "TimerStarted", taskId: "c", atMs: 0 },
  ];
  expect(changedDays(events)).toEqual([
    { taskId: "a", day: "2026-11-10" },
    { taskId: "a", day: "2026-11-11" },
    { taskId: "b", day: "2026-11-09" },
    { taskId: "b", day: "2026-11-10" },
  ]);
});

test("Everhour's total holds a running timer's early part once linday booked it, never more and never less than nothing", () => {
  // linday's timer since 09:00 UTC, Everhour's since 09:27:00: 27 early minutes; 3h of closed entries.
  const run = {
    startedAtMs: DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-12T09:00:00Z")),
    everhourStartedAt: "2026-11-12 09:27:00",
    closedS: 3 * 3600,
  };
  expect([
    // Booked: the early part is in Everhour.
    runBookedSeconds({ ...run, bookedS: 3 * 3600 + 1620 }),
    // Not sent yet: nothing of the run is.
    runBookedSeconds({ ...run, bookedS: 3 * 3600 }),
    // More booked than the early part (a start moved later, not taken back yet): only the early part counts.
    runBookedSeconds({ ...run, bookedS: 3 * 3600 + 3600 }),
    // Less booked than the closed entries (one not sent yet): nothing of the run.
    runBookedSeconds({ ...run, bookedS: 3600 }),
    // Everhour's timer started before linday's (the start moved later): no early part.
    runBookedSeconds({ ...run, everhourStartedAt: "2026-11-12 08:50:00", bookedS: 3 * 3600 + 600 }),
    // Everhour's start unreadable: nothing is taken for booked.
    runBookedSeconds({ ...run, everhourStartedAt: "soon", bookedS: 3 * 3600 + 1620 }),
  ]).toEqual([1620, 0, 1620, 0, 0, 0]);
});
