import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import { addDays, dayPhase, localTimeToMs, millisUntilNextDay, mondayOf } from "./time";

const zone = (name: string) => DateTime.zoneMakeNamedUnsafe(name);

test("a day turns from today to past at local midnight", () => {
  const days = ["2026-11-01", "2026-11-02", "2026-11-03"];
  expect(days.map((day) => dayPhase(day, "2026-11-02"))).toEqual(["past", "today", "future"]);
  expect(days.map((day) => dayPhase(day, "2026-11-03"))).toEqual(["past", "past", "today"]);
});

test("the next day starts at local midnight, also on a 23-hour DST day", () => {
  // Clocks in Zurich jump from 02:00 to 03:00 on 29 March 2026.
  const halfPastMidnight = DateTime.makeZonedUnsafe("2026-03-29T00:30", {
    timeZone: "Europe/Zurich",
    adjustForTimeZone: true,
  });
  expect(millisUntilNextDay(halfPastMidnight) / 3_600_000).toEqual(22.5);
});

test("a typed time lands on the given local day, also west of UTC", () => {
  expect(localTimeToMs("2026-11-02", "9:30", zone("America/New_York"))).toEqual(
    DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-02T14:30:00.000Z")),
  );
});

test("a time that is not HH:mm gives null", () => {
  expect(["9.30", "25:00", "12:60", "", "noon"].map((t) => localTimeToMs("2026-11-02", t, zone("UTC")))).toEqual([
    null,
    null,
    null,
    null,
    null,
  ]);
});

test("adding days crosses month ends", () => {
  expect([addDays("2026-10-31", 1), addDays("2026-03-01", -1)]).toEqual(["2026-11-01", "2026-02-28"]);
});

test("a week starts on Monday, also seen from a Sunday and across the new year", () => {
  expect([mondayOf("2026-11-09"), mondayOf("2026-11-12"), mondayOf("2026-11-15"), mondayOf("2027-01-01")]).toEqual([
    "2026-11-09",
    "2026-11-09",
    "2026-11-09",
    "2026-12-28",
  ]);
});
