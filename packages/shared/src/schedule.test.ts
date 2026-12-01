import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import { at, minutes } from "./fixtures";
import type { TimeOff, WorkSchedule } from "./model";
import {
  DEFAULT_WORK_SCHEDULE,
  evenSchedule,
  finishAtMs,
  isEvenSchedule,
  scheduleProblem,
  targetMinutesOn,
  timeOffMinutesOn,
  timeOffProblem,
  weeklyMinutesOf,
  workdayMinutesOf,
  workdayPlanOn,
} from "./schedule";

const weekdays = ["mon", "tue", "wed", "thu", "fri"] as const;

const even = (effectiveFrom: string, hours: number, workdays: ReadonlyArray<(typeof weekdays)[number]> = weekdays) =>
  evenSchedule({ effectiveFrom, weeklyMinutes: hours * 60, workdays, breakMinutes: 0 });

/** The targets of the seven days starting at `monday`. */
const week = (versions: ReadonlyArray<WorkSchedule>, monday: string, timeOff: ReadonlyArray<TimeOff> = []) =>
  [0, 1, 2, 3, 4, 5, 6].map((days) =>
    targetMinutesOn(
      versions,
      DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${monday}T00:00:00Z`), { days })),
      timeOff,
    ),
  );

test("42 hours over five days is 8h24 a day, and the weekend has no hours", () => {
  expect(week([even("1970-01-01", 42)], "2026-11-23")).toEqual([504, 504, 504, 504, 504, 0, 0]);
});

test("a change of hours applies from its day on and leaves earlier days as they were", () => {
  // Given out of order: the lookup must not depend on the order of the rows.
  const versions = [even("2027-01-04", 36), even("1970-01-01", 42)];
  expect([
    targetMinutesOn(versions, "2026-12-31", []),
    targetMinutesOn(versions, "2027-01-01", []),
    targetMinutesOn(versions, "2027-01-04", []),
    targetMinutesOn(versions, "2027-01-05", []),
  ]).toEqual([504, 504, 432, 432]);
});

test("a change in the middle of a week gives that week the sum of both versions", () => {
  // Wednesday 2026-12-02 on: 36 hours.
  const versions = [even("1970-01-01", 42), even("2026-12-02", 36)];
  const targets = week(versions, "2026-11-30");
  expect(targets).toEqual([504, 504, 432, 432, 432, 0, 0]);
  expect(targets.reduce((sum, m) => sum + m, 0)).toBe(2 * 504 + 3 * 432);
});

test("going to four days makes Friday a day without hours and the other days longer", () => {
  const versions = [even("1970-01-01", 42), even("2027-01-04", 42, ["mon", "tue", "wed", "thu"])];
  expect(week(versions, "2027-01-04")).toEqual([630, 630, 630, 630, 0, 0, 0]);
});

test("the earliest version covers the days before it, and without versions the default applies", () => {
  expect([
    targetMinutesOn([even("2026-06-01", 42), even("2027-01-04", 36)], "2026-01-05", []),
    targetMinutesOn([], "2026-01-05", []),
    targetMinutesOn([], "2026-01-04", []),
  ]).toEqual([504, 480, 0]);
});

test("hours that do not divide evenly go to the first days, so the week adds up", () => {
  const schedule = evenSchedule({
    effectiveFrom: "1970-01-01",
    weeklyMinutes: 100,
    workdays: ["fri", "mon", "wed"],
    breakMinutes: 30,
  });
  expect(schedule).toEqual({
    effectiveFrom: "1970-01-01",
    monMinutes: 34,
    tueMinutes: 0,
    wedMinutes: 33,
    thuMinutes: 0,
    friMinutes: 33,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes: 30,
    startMinutes: null,
    breakStartMinutes: null,
    fullTimeMinutes: null,
  });
  expect(weeklyMinutesOf(schedule)).toBe(100);
});

test("an average working day is the week over its working days, or 8 hours when there are none", () => {
  expect([
    workdayMinutesOf(even("1970-01-01", 42)),
    workdayMinutesOf({ ...DEFAULT_WORK_SCHEDULE, friMinutes: 240 }),
    workdayMinutesOf(even("1970-01-01", 0, [])),
  ]).toEqual([504, 432, 480]);
});

test("a schedule with a short Friday is not an even split", () => {
  expect([isEvenSchedule(even("1970-01-01", 42)), isEvenSchedule({ ...even("1970-01-01", 42), friMinutes: 360 })]).toEqual([
    true,
    false,
  ]);
});

test("the hours are done after the time still to work plus what is left of the usual break", () => {
  const nowMs = at("2026-11-24T13:00");
  const day = { nowMs, targetMinutes: 504, trackedMs: minutes(240), breakMinutes: 45 };
  expect([
    finishAtMs({ ...day, pausedMs: 0 }),
    finishAtMs({ ...day, pausedMs: minutes(30) }),
    // Longer pauses than the usual break do not move the end earlier.
    finishAtMs({ ...day, pausedMs: minutes(90) }),
  ]).toEqual([at("2026-11-24T18:09"), at("2026-11-24T17:39"), at("2026-11-24T17:24")]);
});

test("there is no end to forecast once the hours are done or on a day without hours", () => {
  const nowMs = at("2026-11-24T18:00");
  expect([
    finishAtMs({ nowMs, targetMinutes: 504, trackedMs: minutes(504), breakMinutes: 45, pausedMs: 0 }),
    finishAtMs({ nowMs, targetMinutes: 0, trackedMs: 0, breakMinutes: 45, pausedMs: 0 }),
  ]).toEqual([null, null]);
});

test("a day lies on the clock from its usual start for its hours, with the usual break between", () => {
  // 42 hours, from 08:00, 45 minutes at 12:00.
  const timed = { ...even("1970-01-01", 42), breakMinutes: 45, startMinutes: 480, breakStartMinutes: 720 };
  expect([
    workdayPlanOn([timed], "2026-11-24"),
    // Without times: from 09:00, and the break is not placed.
    workdayPlanOn([{ ...even("1970-01-01", 42), breakMinutes: 45 }], "2026-11-24"),
    workdayPlanOn([timed], "2026-11-28"),
  ]).toEqual([
    { startMinutes: 480, endMinutes: 1029, targetMinutes: 504, pause: { startMinutes: 720, endMinutes: 765 } },
    { startMinutes: 540, endMinutes: 1044, targetMinutes: 504, pause: null },
    null,
  ]);
});

test("a break that would start when the day's hours are done is not part of that day", () => {
  // A four hour Friday from 08:00 is done at 12:00, when the break would start.
  const shortFriday = {
    ...even("1970-01-01", 42),
    friMinutes: 240,
    breakMinutes: 45,
    startMinutes: 480,
    breakStartMinutes: 720,
  };
  expect([workdayPlanOn([shortFriday], "2026-11-27"), workdayPlanOn([shortFriday], "2026-11-26")?.pause]).toEqual([
    { startMinutes: 480, endMinutes: 720, targetMinutes: 240, pause: null },
    { startMinutes: 720, endMinutes: 765 },
  ]);
});

test("a later start from a day on moves that day's hours and leaves earlier days where they were", () => {
  const versions = [
    { ...even("1970-01-01", 42), startMinutes: 480 },
    { ...even("2026-11-30", 42), startMinutes: 600 },
  ];
  expect([
    workdayPlanOn(versions, "2026-11-27")?.startMinutes,
    workdayPlanOn(versions, "2026-11-30")?.startMinutes,
    workdayPlanOn(versions, "2026-11-30")?.endMinutes,
  ]).toEqual([480, 600, 1104]);
});

test("times that do not fit together are named", () => {
  const base = { ...even("1970-01-01", 42), breakMinutes: 45, startMinutes: 480, breakStartMinutes: 720 };
  expect([
    scheduleProblem(base),
    scheduleProblem({ ...base, startMinutes: null }),
    scheduleProblem({ ...base, breakStartMinutes: null, breakMinutes: 0 }),
    scheduleProblem({ ...base, breakMinutes: 0 }),
    scheduleProblem({ ...base, breakStartMinutes: 420 }),
    // Starting with the day is fine.
    scheduleProblem({ ...base, breakStartMinutes: 480 }),
    scheduleProblem({ ...base, breakStartMinutes: 1410 }),
  ]).toEqual([
    null,
    null,
    null,
    "A break with a start time needs a length.",
    "The break starts before the day does.",
    null,
    "The break runs past midnight.",
  ]);
});

test("before the usual start of a day not begun, the hours are counted from that start", () => {
  const day = { targetMinutes: 504, breakMinutes: 45, startAtMs: at("2026-11-24T08:00") };
  expect([
    finishAtMs({ ...day, nowMs: at("2026-11-24T07:00"), trackedMs: 0, pausedMs: 0 }),
    // Begun early: from now, the start no longer matters.
    finishAtMs({ ...day, nowMs: at("2026-11-24T07:30"), trackedMs: minutes(30), pausedMs: 0 }),
    // Not begun and past the start: from now.
    finishAtMs({ ...day, nowMs: at("2026-11-24T10:00"), trackedMs: 0, pausedMs: 0 }),
  ]).toEqual([at("2026-11-24T17:09"), at("2026-11-24T16:09"), at("2026-11-24T19:09")]);
});

/** Time off on `startDay` (to `endDay`), a full day unless said otherwise. */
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

test("a full day off has no hours, a half day half of them, and hours off are taken from the day", () => {
  const versions = [even("1970-01-01", 42)];
  // Monday 2026-11-23 to Friday: full, half, two hours, nothing, nothing.
  const timeOff = [
    off("a", "2026-11-23"),
    off("b", "2026-11-24", { portion: "half" }),
    off("c", "2026-11-25", { portion: "hours", minutes: 120 }),
  ];
  expect(week(versions, "2026-11-23", timeOff)).toEqual([0, 252, 384, 504, 504, 0, 0]);
});

test("several entries on a day add up, and a day never has less than no hours", () => {
  const versions = [even("1970-01-01", 42)];
  const day = "2026-11-24";
  expect([
    targetMinutesOn(versions, day, [off("a", day, { portion: "half" }), off("b", day, { portion: "hours", minutes: 120 })]),
    targetMinutesOn(versions, day, [off("a", day, { portion: "half" }), off("b", day, { portion: "half" })]),
    targetMinutesOn(versions, day, [off("a", day, { portion: "hours", minutes: 600 })]),
    targetMinutesOn(versions, day, [off("a", day), off("b", day, { portion: "half" })]),
    // What is off is never more than the day has.
    timeOffMinutesOn(versions, day, [off("a", day, { portion: "hours", minutes: 600 })]),
  ]).toEqual([132, 0, 0, 0, 504]);
});

test("time off covers its first and last day and no day outside them", () => {
  const versions = [even("1970-01-01", 42)];
  const timeOff = [off("a", "2026-11-24", { endDay: "2026-11-26" })];
  expect(week(versions, "2026-11-23", timeOff)).toEqual([504, 0, 0, 0, 504, 0, 0]);
});

test("a range over a weekend leaves Saturday's hours unless it includes weekends", () => {
  // Six days of 7 hours, Saturday among them. Friday 2026-11-27 to Monday 2026-11-30.
  const versions = [
    evenSchedule({
      effectiveFrom: "1970-01-01",
      weeklyMinutes: 42 * 60,
      workdays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      breakMinutes: 0,
    }),
  ];
  const range = { endDay: "2026-11-30" };
  const days = ["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"];
  expect([
    days.map((day) => targetMinutesOn(versions, day, [off("a", "2026-11-27", range)])),
    days.map((day) => targetMinutesOn(versions, day, [off("a", "2026-11-27", { ...range, weekends: "include" })])),
  ]).toEqual([
    [0, 420, 0, 0],
    [0, 0, 0, 0],
  ]);
});

test("a range over a schedule change takes each day by its own version, half of an odd day rounded", () => {
  // 42h until Wednesday, then 40.25h: 483 minutes a day, half of it 241.5. Weekends included, as the user's are.
  const versions = [even("1970-01-01", 42), even("2026-11-26", 40.25)];
  const halfWeek = [off("a", "2026-11-23", { endDay: "2026-11-29", portion: "half", weekends: "include" })];
  expect(week(versions, "2026-11-23", halfWeek)).toEqual([252, 252, 252, 241, 241, 0, 0]);
});

test("time off on a day without hours takes nothing", () => {
  expect(timeOffMinutesOn([even("1970-01-01", 42)], "2026-11-28", [off("a", "2026-11-28")])).toBe(0);
});

test("time off that does not fit together is named", () => {
  expect([
    timeOffProblem(off("a", "2026-11-24", { endDay: "2026-11-23" })),
    timeOffProblem(off("a", "2026-11-24", { portion: "hours" })),
    timeOffProblem(off("a", "2026-11-24", { minutes: 120 })),
    timeOffProblem(off("a", "2026-11-24", { portion: "hours", minutes: 120 })),
  ]).toEqual([
    "Time off a ends before it starts.",
    "Time off a is by the hour but has no minutes.",
    "Time off a has minutes but is not by the hour.",
    null,
  ]);
});
