import { expect, test } from "bun:test";
import type { Command } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Admin, type Snapshot } from "./Admin";
import { Commands } from "./Commands";
import { fitsSomeLocalDay } from "./invariants";
import { runTest, setLocalTime } from "./testing";

/*
 * A backup is restored where its owner is now: after a journey, a move, or on
 * a machine set to another time zone. Its entries keep the local days they
 * were tracked on.
 */

const WRITER_ZONE = "Europe/Zurich";

/** Epoch millis of a local time in `zone`. */
const at = (local: string, zone: string) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(local, { timeZone: DateTime.zoneMakeNamedUnsafe(zone), adjustForTimeZone: true }),
  );

const interval = (from: string, to: string) => ({
  _tag: "Interval" as const,
  startedAtMs: at(from, WRITER_ZONE),
  endedAtMs: at(to, WRITER_ZONE),
});

const run = Effect.fn("run")(function* (commands: ReadonlyArray<Command>) {
  for (const command of commands) yield* (yield* Commands).execute(command);
});

/**
 * Written in Zurich: an entry late in the evening (23:30), one just after
 * midnight (00:10), and a long one on the day the clocks go back (a 25-hour
 * day, 2026-10-25), each on its own local day.
 */
const writtenInZurich = () =>
  runTest(
    Effect.gen(function* () {
      yield* setLocalTime("2026-11-05T09:00");
      yield* run([
        { _tag: "CreateTask", id: "a", title: "Evening and morning" },
        { _tag: "AddTimeEntry", id: "late", taskId: "a", time: interval("2026-11-02T23:30", "2026-11-02T23:55") },
        { _tag: "AddTimeEntry", id: "early", taskId: "a", time: interval("2026-11-03T00:10", "2026-11-03T00:40") },
        { _tag: "AddTimeEntry", id: "dst", taskId: "a", time: interval("2026-10-25T00:05", "2026-10-25T23:55") },
      ]);
      return (yield* (yield* Admin).exportJson).json;
    }),
    { timeZone: WRITER_ZONE },
  );

const importIn = (json: string, timeZone: string, edit: (snapshot: Snapshot) => Snapshot = (s) => s) =>
  runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const snapshot = edit(yield* admin.parseSnapshot(json));
      const result = yield* Effect.result(admin.importSnapshot(snapshot, { dryRun: false }));
      return result._tag === "Success"
        ? { imported: true as const, entries: (yield* admin.exportSnapshot).timeEntries.map((e) => [e.id, e.day]) }
        : { imported: false as const, issues: result.failure.issues };
    }),
    { timeZone },
  );

const ZURICH_DAYS = [
  ["dst", "2026-10-25"],
  ["early", "2026-11-03"],
  ["late", "2026-11-02"],
];

test("a backup written in one time zone imports west and east of it, each entry on the day it was tracked", async () => {
  const json = await writtenInZurich();
  // Los Angeles sees 23:30 Zurich as 14:30 the same day, Auckland 00:10 Zurich as 12:10 the same day, and both
  // see the 23:50-hour entry on the 25-hour day cross their own midnight.
  const results = await Promise.all(
    ["America/Los_Angeles", "Pacific/Auckland", "Asia/Tokyo", WRITER_ZONE].map((zone) => importIn(json, zone)),
  );
  expect(results).toEqual([
    { imported: true, entries: ZURICH_DAYS },
    { imported: true, entries: ZURICH_DAYS },
    { imported: true, entries: ZURICH_DAYS },
    { imported: true, entries: ZURICH_DAYS },
  ]);
});

test("a backup with an interval longer than a day, or on a day far from its start, is still refused", async () => {
  const json = await writtenInZurich();
  const stretched = await importIn(json, "America/Los_Angeles", (snapshot) => ({
    ...snapshot,
    // 25½ hours: no local day anywhere is that long.
    timeEntries: snapshot.timeEntries.map((e) =>
      e.id === "dst" && e.startedAtMs !== null
        ? { ...e, endedAtMs: e.startedAtMs + 25.5 * 3_600_000, durationMs: 25.5 * 3_600_000 }
        : e,
    ),
  }));
  const moved = await importIn(json, "America/Los_Angeles", (snapshot) => ({
    ...snapshot,
    // Dated two days after it was tracked: no time zone is that far ahead.
    timeEntries: snapshot.timeEntries.map((e) => (e.id === "late" ? { ...e, day: "2026-11-04" } : e)),
    taskDays: [...snapshot.taskDays, { ...snapshot.taskDays[0]!, day: "2026-11-04" }],
  }));
  expect(stretched).toEqual({ imported: false, issues: ["an interval is not within its local day: dst"] });
  expect(moved).toEqual({ imported: false, issues: ["an interval is not within its local day: late"] });
});

test("an interval fits a local day only at an offset in use on Earth, and for at most 25 hours", () => {
  const utc = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));
  expect([
    // 23:30 to 23:55 UTC on its day.
    fitsSomeLocalDay("2026-11-02", utc("2026-11-02T23:30:00Z"), utc("2026-11-02T23:55:00Z")),
    // The same instant is already 2026-11-03 at UTC+1 and later.
    fitsSomeLocalDay("2026-11-03", utc("2026-11-02T23:30:00Z"), utc("2026-11-02T23:55:00Z")),
    // At UTC+14 the earliest: 10:00 UTC is midnight of the next day there.
    fitsSomeLocalDay("2026-11-03", utc("2026-11-02T10:00:00Z"), utc("2026-11-02T11:00:00Z")),
    fitsSomeLocalDay("2026-11-03", utc("2026-11-02T09:59:00Z"), utc("2026-11-02T11:00:00Z")),
    // At UTC-12 the latest: 11:59 UTC is still the day before there.
    fitsSomeLocalDay("2026-11-01", utc("2026-11-02T11:59:00Z"), utc("2026-11-02T11:59:30Z")),
    fitsSomeLocalDay("2026-11-01", utc("2026-11-02T12:00:00Z"), utc("2026-11-02T12:30:00Z")),
    // 25 hours fit (a day the clocks go back), 25 hours and a minute do not.
    fitsSomeLocalDay("2026-10-25", utc("2026-10-24T22:00:00Z"), utc("2026-10-25T23:00:00Z")),
    fitsSomeLocalDay("2026-10-25", utc("2026-10-24T22:00:00Z"), utc("2026-10-25T23:01:00Z")),
    // An end before the start.
    fitsSomeLocalDay("2026-11-02", utc("2026-11-02T12:00:00Z"), utc("2026-11-02T11:00:00Z")),
  ]).toEqual([true, true, true, false, true, false, true, false, false]);
});

test("a backup taken while a timer ran just after midnight imports where it is still the day before", async () => {
  const json = await runTest(
    Effect.gen(function* () {
      yield* setLocalTime("2026-11-03T00:10");
      yield* run([
        { _tag: "CreateTask", id: "a", title: "Running" },
        { _tag: "Start", taskId: "a" },
      ]);
      return (yield* (yield* Admin).exportJson).json;
    }),
    { timeZone: WRITER_ZONE },
  );
  // 00:10 in Zurich is 15:10 the day before in Los Angeles.
  expect(await importIn(json, "America/Los_Angeles")).toEqual({ imported: true, entries: [] });
});
