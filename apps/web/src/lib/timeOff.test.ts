import { expect, test } from "bun:test";
import { evenSchedule, type TimeOff } from "@linday/shared";
import { dayOffLabel, dayOffOn, sourceNames } from "./timeOff";

const fortyTwo = evenSchedule({
  effectiveFrom: "1970-01-01",
  weeklyMinutes: 42 * 60,
  workdays: ["mon", "tue", "wed", "thu", "fri"],
  breakMinutes: 0,
});

const off = (sourceId: string, startDay: string, parts: Partial<TimeOff> = {}): TimeOff => ({
  source: "everhour",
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

const DAY = "2026-10-16"; // a Friday

test("a day's time off reads by its note, else its kind, with the amount when it is not the whole day", () => {
  const said = (entries: TimeOff[]) => {
    const dayOff = dayOffOn([fortyTwo], DAY, entries);
    return dayOff === null ? null : [dayOffLabel(dayOff), dayOff.amount, dayOff.fullDay];
  };
  expect([
    said([off("1", DAY)]),
    // Everhour's own entries carry the kind as their note.
    said([off("1", DAY, { note: "Vacation" })]),
    said([off("1", DAY, { kind: "Holiday", note: "Christmas" })]),
    said([off("1", DAY, { portion: "half" })]),
    said([off("1", DAY, { portion: "hours", minutes: 120, kind: "Paid leave", note: "Dentist" })]),
  ]).toEqual([
    ["Vacation", "Full day", true],
    ["Vacation", "Full day", true],
    ["Christmas · Holiday", "Full day", true],
    ["Vacation · half day", "Half day (4h 12m)", false],
    ["Dentist · 2h", "2h", false],
  ]);
});

test("several entries on a day read as one: both names and what they take off together", () => {
  const morning = off("1", DAY, { portion: "half" });
  const doctor = off("2", DAY, { source: "calendar", portion: "hours", minutes: 120, note: "Dentist" });
  const both = dayOffOn([fortyTwo], DAY, [morning, doctor])!;
  const whole = dayOffOn([fortyTwo], DAY, [morning, off("3", DAY, { portion: "half" })])!;
  expect([
    [dayOffLabel(both), both.amount, both.offMinutes, both.scheduledMinutes, sourceNames(both)],
    [dayOffLabel(whole), whole.amount, whole.fullDay],
  ]).toEqual([
    ["Vacation, Dentist · 6h 12m", "6h 12m", 372, 504, "Everhour, calendar"],
    ["Vacation", "Full day", true],
  ]);
});

test("a day has no time off to show when none covers it or it has no hours anyway", () => {
  expect([
    dayOffOn([fortyTwo], DAY, []),
    dayOffOn([fortyTwo], DAY, [off("1", "2026-10-15")]),
    // A Saturday inside a range.
    dayOffOn([fortyTwo], "2026-10-17", [off("1", DAY, { endDay: "2026-10-19", weekends: "include" })]),
  ]).toEqual([null, null, null]);
});
