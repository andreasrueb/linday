import { expect, test } from "bun:test";
import {
  type Command,
  decide,
  DEFAULT_WORK_SCHEDULE,
  emptyContext,
  evenSchedule,
  targetMinutesOn,
  userOrigin,
  weeklyMinutesOf,
  type WorkSchedule,
} from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import {
  deleteEffect,
  describeDays,
  describePastDays,
  describeSchedule,
  draftOf,
  editModeOf,
  formatHours,
  formatTimeOfDay,
  nextMonday,
  parseHours,
  parsePercent,
  parseTimeOfDay,
  saveCommands,
  scheduleOf,
  weekTargetMinutes,
  withFullTime,
  withPercent,
  withWeeklyHours,
} from "./schedule";

const fortyTwo = evenSchedule({
  effectiveFrom: "1970-01-01",
  weeklyMinutes: 42 * 60,
  workdays: ["mon", "tue", "wed", "thu", "fri"],
  breakMinutes: 45,
});

test("typed hours become minutes; a bare number counts as hours, not minutes", () => {
  expect(["42", "8.4", "8,5", "8h", " 8H24 ", "8h 24m", "8:24", "0"].map(parseHours)).toEqual([
    2520, 504, 510, 480, 504, 504, 504, 0,
  ]);
  expect(["", "h", "8:75", "-8", "eight", "8h90"].map(parseHours)).toEqual([null, null, null, null, null, null]);
});

test("minutes read as hours and minutes", () => {
  expect([2520, 504, 45, 0, 60].map(formatHours)).toEqual(["42h", "8h 24m", "45m", "0h", "1h"]);
});

test("a new version starts on the Monday after today by default, a week later on a Monday", () => {
  // Tuesday, Sunday and Monday.
  expect(["2026-11-24", "2026-11-29", "2026-11-30"].map(nextMonday)).toEqual(["2026-11-30", "2026-11-30", "2026-12-07"]);
});

test("a week's hours are the sum of its days, also when the schedule changes on its Wednesday", () => {
  const thirtySix = evenSchedule({
    effectiveFrom: "2026-12-02",
    weeklyMinutes: 36 * 60,
    workdays: ["mon", "tue", "wed", "thu"],
    breakMinutes: 0,
  });
  expect([
    weekTargetMinutes([fortyTwo, thirtySix], "2026-11-23", []),
    // Mon and Tue at 8h24, Wed and Thu at 9h, Friday off.
    weekTargetMinutes([fortyTwo, thirtySix], "2026-11-30", []),
    weekTargetMinutes([fortyTwo, thirtySix], "2026-12-07", []),
    // A half day off on Friday 27 November.
    weekTargetMinutes([fortyTwo, thirtySix], "2026-11-23", [
      {
        source: "everhour",
        sourceId: "1",
        startDay: "2026-11-27",
        endDay: "2026-11-27",
        portion: "half",
        minutes: null,
        weekends: "skip",
        kind: "Vacation",
        note: null,
      },
    ]),
  ]).toEqual([2520, 2 * 504 + 2 * 540, 2160, 2520 - 252]);
});

test("working days read as a range only when they are consecutive", () => {
  expect([
    describeDays(["mon", "tue", "wed", "thu", "fri"]),
    describeDays(["mon", "wed", "fri"]),
    describeDays(["sat", "sun"]),
    describeDays([]),
  ]).toEqual(["Mon to Fri", "Mon, Wed, Fri", "Sat, Sun", "no working days"]);
});

test("a schedule reads as its week, days and break; uneven days are listed", () => {
  expect([describeSchedule(fortyTwo), describeSchedule({ ...DEFAULT_WORK_SCHEDULE, friMinutes: 240 })]).toEqual([
    "42h a week · Mon to Fri, 8h 24m a day · 45m break",
    "36h a week · Mon 8h, Tue 8h, Wed 8h, Thu 8h, Fri 4h",
  ]);
});

test("a schedule opened in the form and saved unchanged stays the same", () => {
  const shortFriday = { ...fortyTwo, friMinutes: 360 };
  const timed = { ...fortyTwo, startMinutes: 480, breakStartMinutes: 725 };
  expect([scheduleOf(draftOf(fortyTwo)), scheduleOf(draftOf(shortFriday)), scheduleOf(draftOf(timed))]).toEqual([
    { _tag: "Valid", schedule: fortyTwo },
    { _tag: "Valid", schedule: shortFriday },
    { _tag: "Valid", schedule: timed },
  ]);
});

test("a time of day is typed as hours and minutes and reads back with two digits each", () => {
  expect(["08:00", "8:05", "23:59", "24:00", "8", "8:60", ""].map(parseTimeOfDay)).toEqual([
    480,
    485,
    1439,
    null,
    null,
    null,
    null,
  ]);
  expect([480, 485, 1439, 0].map(formatTimeOfDay)).toEqual(["08:00", "08:05", "23:59", "00:00"]);
});

test("a schedule with a usual start and break time names both", () => {
  expect(describeSchedule({ ...fortyTwo, startMinutes: 480, breakStartMinutes: 720 })).toBe(
    "42h a week · Mon to Fri, 8h 24m a day · from 08:00 · 45m break at 12:00",
  );
});

test("the form spreads the typed week over the picked days, and takes typed days as they are", () => {
  const draft = draftOf(fortyTwo);
  const fourDays = scheduleOf({ ...draft, weeklyHours: "36", workdays: ["mon", "tue", "wed", "thu"], breakText: "" });
  const custom = scheduleOf({
    ...draft,
    custom: true,
    dayHours: { ...draft.dayHours, mon: "9", fri: "6:30" },
    // A day typed but not picked does not count.
    workdays: ["mon", "fri"],
  });
  expect(fourDays).toEqual({
    _tag: "Valid",
    schedule: { ...fortyTwo, monMinutes: 540, tueMinutes: 540, wedMinutes: 540, thuMinutes: 540, friMinutes: 0, breakMinutes: 0 },
  });
  expect(
    custom._tag === "Valid" && [
      custom.schedule.monMinutes,
      custom.schedule.tueMinutes,
      custom.schedule.friMinutes,
      weeklyMinutesOf(custom.schedule),
    ],
  ).toEqual([540, 0, 390, 930]);
});

test("the form says what is wrong instead of saving hours that cannot be", () => {
  const draft = draftOf(fortyTwo);
  const message = (changed: Partial<typeof draft>) => {
    const result = scheduleOf({ ...draft, ...changed });
    return result._tag === "Invalid" ? result.message : "saved";
  };
  expect([
    message({ weeklyHours: "many" }),
    message({ workdays: [] }),
    message({ weeklyHours: "130" }),
    message({ breakText: "later" }),
    message({ effectiveFrom: "2027-02-30" }),
    message({ custom: true, dayHours: { ...draft.dayHours, tue: "25" } }),
    message({ custom: true, dayHours: { ...draft.dayHours, wed: "" } }),
    message({ startText: "early" }),
    message({ breakStartText: "noon" }),
    message({ startText: "09:00", breakStartText: "08:00" }),
    message({ breakText: "", breakStartText: "12:00" }),
    // Typed hours per day keep the times too.
    message({ custom: true, startText: "09:00", breakStartText: "08:00" }),
  ]).toEqual([
    "Type the hours a week, e.g. 42 or 42:30.",
    "Pick at least one working day.",
    "That is more than 24 hours a day.",
    "Type the break as a duration, e.g. 45m.",
    "Pick the day the schedule starts on.",
    "Tue has more than 24 hours.",
    "Type the hours for Wed, e.g. 8 or 8:24.",
    "Type the start as a time, e.g. 08:00.",
    "Type when the break starts as a time, e.g. 12:00.",
    "The break starts before the day does.",
    "A break with a start time needs a length.",
    "The break starts before the day does.",
  ]);
});

const fiveDays = ["mon", "tue", "wed", "thu", "fri"] as const;
// 80% of 42 hours: 33h 36m, which five days do not divide.
const eighty = evenSchedule({
  effectiveFrom: "1970-01-01",
  weeklyMinutes: 2016,
  workdays: fiveDays,
  breakMinutes: 45,
  fullTimeMinutes: 2520,
});

test("a share is typed with or without its sign and a decimal point or comma; none and zero are no share", () => {
  expect(["80", " 80% ", "62.5", "62,5 %", "100", "0", "", "-5", "half", "8.0001"].map(parsePercent)).toEqual([
    80,
    80,
    62.5,
    62.5,
    100,
    null,
    null,
    null,
    null,
    null,
  ]);
});

test("typing a share takes it of the hours typed so far, and of the same full-time week when it is typed again", () => {
  const eightyOfFortyTwo = withPercent(draftOf(fortyTwo), "80");
  // Emptied on the way to another share: the hours stay, and so does the week to take the next share of.
  const emptied = withPercent(eightyOfFortyTwo, "");
  const sixty = withPercent(emptied, "60");
  const longerWeek = withFullTime(sixty, "43");
  const byHand = withWeeklyHours(longerWeek, "30");
  expect(
    [eightyOfFortyTwo, emptied, sixty, longerWeek, byHand].map((draft) => [
      draft.weeklyHours,
      draft.percentText,
      draft.fullTimeText,
    ]),
  ).toEqual([
    ["33h 36m", "80", "42h"],
    ["33h 36m", "", "42h"],
    ["25h 12m", "60", "42h"],
    ["25h 48m", "60", "43"],
    ["30", "", "43"],
  ]);
  expect([scheduleOf(eightyOfFortyTwo), scheduleOf(emptied), scheduleOf(byHand)]).toEqual([
    { _tag: "Valid", schedule: eighty },
    // Hours typed as they are have no full-time week.
    { _tag: "Valid", schedule: { ...eighty, fullTimeMinutes: null } },
    { _tag: "Valid", schedule: evenSchedule({ ...eighty, weeklyMinutes: 1800, workdays: fiveDays, fullTimeMinutes: null }) },
  ]);
});

test("a share reads back from the saved minutes exactly, also when it has decimals", () => {
  const third = evenSchedule({ ...eighty, weeklyMinutes: 840, workdays: fiveDays });
  const odd = evenSchedule({ ...eighty, weeklyMinutes: 1234, workdays: fiveDays, fullTimeMinutes: 2535 });
  // Hours typed per day keep the full-time week they are a share of.
  const uneven = { ...eighty, friMinutes: 300 };
  expect([eighty, third, odd, uneven].map((schedule) => draftOf(schedule).percentText)).toEqual([
    "80",
    "33.333",
    "48.679",
    "75.913",
  ]);
  expect([eighty, third, odd, uneven].map((schedule) => scheduleOf(draftOf(schedule)))).toEqual([
    { _tag: "Valid", schedule: eighty },
    { _tag: "Valid", schedule: third },
    { _tag: "Valid", schedule: odd },
    { _tag: "Valid", schedule: uneven },
  ]);
});

test("a schedule that is a share names it, and says about when its days differ by a minute", () => {
  expect([describeSchedule(eighty), describeSchedule({ ...eighty, friMinutes: 300 })]).toEqual([
    "33h 36m a week (80% of 42h) · Mon to Fri, about 6h 43m a day · 45m break",
    "31h 53m a week (75.913% of 42h) · Mon 6h 44m, Tue 6h 43m, Wed 6h 43m, Thu 6h 43m, Fri 5h · 45m break",
  ]);
});

test("a share that cannot be is refused, but not while hours are typed per day and it is not shown", () => {
  const draft = withPercent(draftOf(fortyTwo), "80");
  const message = (changed: Partial<typeof draft>) => {
    const result = scheduleOf({ ...draft, ...changed });
    return result._tag === "Invalid" ? result.message : "saved";
  };
  expect([
    message({ percentText: "most" }),
    message({ fullTimeText: "" }),
    message({ fullTimeText: "0" }),
    message({ fullTimeText: "169" }),
    // 400% of 42 hours is 168 hours, on five days.
    message({ percentText: "400" }),
    message({ custom: true, percentText: "most", fullTimeText: "" }),
  ]).toEqual([
    "Type the workload as a percentage, e.g. 80.",
    "Type the full-time week in hours, e.g. 42.",
    "Type the full-time week in hours, e.g. 42.",
    "Type the full-time week in hours, e.g. 42.",
    "That is more than 24 hours a day.",
    "saved",
  ]);
});

/* Saving and deleting against days that are over. Today is Tuesday, 2026-11-24. */

const TODAY = "2026-11-24";
const hours = (effectiveFrom: string, weekly: number) =>
  evenSchedule({ effectiveFrom, weeklyMinutes: weekly * 60, workdays: fiveDays, breakMinutes: 0 });

/** The versions after the commands, by the rules that save them. */
const after = (saved: ReadonlyArray<WorkSchedule>, commands: ReadonlyArray<Command>): WorkSchedule[] => {
  let versions = [...saved];
  for (const command of commands) {
    const result = decide(
      command,
      { ...emptyContext, workSchedules: versions },
      { nowMs: 0, zone: DateTime.zoneMakeNamedUnsafe("Europe/Zurich"), origin: userOrigin, idPrefix: "t" },
    );
    if (Result.isFailure(result)) throw new Error(`refused: ${command._tag}`);
    for (const change of result.success) {
      if (change._tag === "PutWorkSchedule") {
        versions = [...versions.filter((version) => version.effectiveFrom !== change.after.effectiveFrom), change.after];
      }
      if (change._tag === "DeleteWorkSchedule") {
        versions = versions.filter((version) => version.effectiveFrom !== change.schedule.effectiveFrom);
      }
    }
  }
  return versions.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
};

const saved = (input: Parameters<typeof saveCommands>[0]): WorkSchedule[] | string => {
  const plan = saveCommands(input);
  return plan._tag === "Invalid" ? plan.message : after(input.saved, plan.commands);
};

test("changing the version in force starts today and leaves the days before as they were", () => {
  const fromStart = hours("1970-01-01", 42);
  const sinceJuly = hours("2026-07-01", 40);
  const versions = [fromStart, sinceJuly];
  // The form keeps the start day of the version it opened.
  const edited = { ...hours("2026-07-01", 32), fullTimeMinutes: 2400 };
  const result = saved({ saved: versions, original: sinceJuly, schedule: edited, today: TODAY, correctPast: false });
  expect(result).toEqual([fromStart, sinceJuly, { ...edited, effectiveFrom: TODAY }]);
  expect(
    ["2026-06-30", "2026-07-01", "2026-11-23", TODAY, "2026-11-25"].map((day) =>
      targetMinutesOn(result as WorkSchedule[], day, []),
    ),
  ).toEqual([504, 480, 480, 384, 384]);
});

test("the past is corrected only when asked for, and then the version changes in place", () => {
  const fromStart = hours("1970-01-01", 42);
  const sinceJuly = hours("2026-07-01", 40);
  const edited = hours("2026-07-01", 32);
  expect(
    saved({ saved: [fromStart, sinceJuly], original: sinceJuly, schedule: edited, today: TODAY, correctPast: true }),
  ).toEqual([fromStart, edited]);
});

test("saving the version in force unchanged adds no version", () => {
  const fromStart = hours("1970-01-01", 42);
  expect(
    saveCommands({ saved: [fromStart], original: fromStart, schedule: { ...fromStart }, today: TODAY, correctPast: false }),
  ).toEqual({ _tag: "Save", commands: [] });
});

test("the first schedule and a version that has not started are saved as typed", () => {
  const next = hours("2026-11-30", 36);
  const fromStart = hours("1970-01-01", 42);
  expect([
    // Nothing saved: the default was never chosen, so there is no past to keep.
    saved({ saved: [], original: DEFAULT_WORK_SCHEDULE, schedule: fromStart, today: TODAY, correctPast: false }),
    // A version from next Monday changes no day that is over, and can move.
    saved({
      saved: [fromStart, next],
      original: next,
      schedule: hours("2026-12-07", 30),
      today: TODAY,
      correctPast: false,
    }),
    // A version starting today has no past day either.
    saved({
      saved: [fromStart, hours(TODAY, 40)],
      original: hours(TODAY, 40),
      schedule: hours(TODAY, 30),
      today: TODAY,
      correctPast: false,
    }),
  ]).toEqual([[fromStart], [fromStart, hours("2026-12-07", 30)], [fromStart, hours(TODAY, 30)]]);
});

test("the earliest version keeps the past also when it starts today or later", () => {
  // The version from the start was deleted, so one that starts next Monday covers every day before it.
  const next = hours("2026-11-30", 36);
  const today = hours(TODAY, 36);
  const fromNext = saved({ saved: [next], original: next, schedule: hours("2026-11-30", 30), today: TODAY, correctPast: false });
  const fromToday = saved({ saved: [today], original: today, schedule: hours(TODAY, 30), today: TODAY, correctPast: false });
  expect([fromNext, fromToday]).toEqual([
    [hours("1970-01-01", 36), hours(TODAY, 30)],
    [hours("1970-01-01", 36), hours(TODAY, 30)],
  ]);
});

test("a version superseded before today covers only past days, and one day cannot start two versions", () => {
  const fromStart = hours("1970-01-01", 42);
  const sinceJuly = hours("2026-07-01", 40);
  const next = hours("2026-11-30", 36);
  const versions = [fromStart, sinceJuly, next];
  expect([
    editModeOf(versions, fromStart, TODAY),
    editModeOf(versions, sinceJuly, TODAY),
    editModeOf(versions, next, TODAY),
    // The last day of a version that ends tomorrow is not over.
    editModeOf([fromStart, hours("2026-11-25", 36)], fromStart, TODAY),
    editModeOf([fromStart, hours(TODAY, 36)], fromStart, TODAY),
    editModeOf([], DEFAULT_WORK_SCHEDULE, TODAY),
  ]).toEqual([
    { _tag: "PastOnly", past: { from: null, until: "2026-06-30" } },
    { _tag: "FromToday", past: { from: "2026-07-01", until: "2026-11-23" } },
    { _tag: "Plain" },
    { _tag: "FromToday", past: { from: null, until: "2026-11-23" } },
    { _tag: "PastOnly", past: { from: null, until: "2026-11-23" } },
    { _tag: "Plain" },
  ]);
  expect(saved({ saved: versions, original: null, schedule: hours("2026-07-01", 30), today: TODAY, correctPast: false })).toBe(
    "Another version already starts on that day. Change that one instead.",
  );
});

test("deleting a version says which past days change and what they follow", () => {
  const fromStart = hours("1970-01-01", 42);
  const sinceJuly = hours("2026-07-01", 40);
  const next = hours("2026-11-30", 36);
  const versions = [fromStart, sinceJuly, next];
  expect([
    deleteEffect(versions, fromStart, TODAY),
    deleteEffect(versions, sinceJuly, TODAY),
    deleteEffect(versions, next, TODAY),
  ]).toEqual([
    { replacement: sinceJuly, past: { from: null, until: "2026-06-30" } },
    { replacement: fromStart, past: { from: "2026-07-01", until: "2026-11-23" } },
    { replacement: sinceJuly, past: null },
  ]);
  expect([
    describePastDays({ from: null, until: "2026-06-30" }),
    describePastDays({ from: "2026-07-01", until: "2026-11-23" }),
    describePastDays({ from: "2026-11-23", until: "2026-11-23" }),
  ]).toEqual(["every day up to Tue, Jun 30, 2026", "Wed, Jul 1, 2026 to Mon, Nov 23, 2026", "Mon, Nov 23, 2026"]);
});
