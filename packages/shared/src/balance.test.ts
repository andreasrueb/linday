import { expect, test } from "bun:test";
import { balanceDays, balanceOn, daysWithoutTime, type BalanceInput } from "./balance";
import type { BalanceCorrection, TimeOff } from "./model";
import { evenSchedule } from "./schedule";

const weekdays = ["mon", "tue", "wed", "thu", "fri"] as const;
const hours42 = evenSchedule({ effectiveFrom: "1970-01-01", weeklyMinutes: 2520, workdays: weekdays, breakMinutes: 0 });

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

const input = (parts: Partial<BalanceInput>): BalanceInput => ({
  start: { firstDay: "2026-11-02", openingMinutes: 0, note: null },
  corrections: [],
  versions: [hours42],
  timeOff: [],
  worked: new Map(),
  through: "2026-11-08",
  ...parts,
});

/** Day and balance of each counted day, the part most rules change. */
const balances = (parts: Partial<BalanceInput>) => balanceDays(input(parts)).map((day) => [day.day, day.balanceMinutes]);

test("each working day adds what was worked less 8h24, and a day worked on the weekend adds all of it", () => {
  const worked = new Map([
    ["2026-11-02", 504],
    ["2026-11-03", 534],
    ["2026-11-04", 474],
    ["2026-11-05", 504],
    ["2026-11-06", 504],
    ["2026-11-07", 120],
  ]);
  expect(balances({ worked })).toEqual([
    ["2026-11-02", 0],
    ["2026-11-03", 30],
    ["2026-11-04", 0],
    ["2026-11-05", 0],
    ["2026-11-06", 0],
    ["2026-11-07", 120],
    ["2026-11-08", 120],
  ]);
});

test("days before the start do not count, and the opening balance carries in", () => {
  const worked = new Map([
    ["2026-11-02", 0],
    ["2026-11-05", 504],
    ["2026-11-06", 534],
  ]);
  const start = { firstDay: "2026-11-05", openingMinutes: 1110, note: "HR statement" };
  expect(balances({ worked, start, through: "2026-11-06" })).toEqual([
    ["2026-11-05", 1110],
    ["2026-11-06", 1140],
  ]);
});

test("a start after the last day to count counts nothing and stands at the opening balance", () => {
  const start = { firstDay: "2026-11-26", openingMinutes: -90, note: null };
  const days = balanceDays(input({ start, through: "2026-11-25" }));
  expect(days).toEqual([]);
  expect(balanceOn(start, days, [], "2026-11-26")).toBe(-90);
});

test("time off takes its hours off the target, so a day off costs nothing and half a day needs half the hours", () => {
  const timeOff = [
    off("1", "2026-11-03"),
    off("2", "2026-11-04", { portion: "half" }),
    off("3", "2026-11-05", { portion: "hours", minutes: 180 }),
  ];
  const worked = new Map([
    ["2026-11-02", 504],
    ["2026-11-04", 252],
    ["2026-11-05", 324],
  ]);
  const days = balanceDays(input({ timeOff, worked, through: "2026-11-05" }));
  expect(days.map((day) => [day.day, day.offMinutes, day.targetMinutes, day.balanceMinutes])).toEqual([
    ["2026-11-02", 0, 504, 0],
    ["2026-11-03", 504, 0, 0],
    ["2026-11-04", 252, 252, 0],
    ["2026-11-05", 180, 324, 0],
  ]);
});

test("a change of hours counts from its day on", () => {
  const part = evenSchedule({ effectiveFrom: "2026-11-05", weeklyMinutes: 2016, workdays: weekdays, breakMinutes: 0 });
  const worked = new Map([
    ["2026-11-04", 504],
    ["2026-11-05", 504],
  ]);
  // 80% from Thursday: 6h43 a day (2016 / 5 = 403.2, the extra minute on Monday).
  expect(
    balances({
      versions: [hours42, part],
      worked,
      start: { firstDay: "2026-11-04", openingMinutes: 0, note: null },
      through: "2026-11-05",
    }),
  ).toEqual([
    ["2026-11-04", 0],
    ["2026-11-05", 101],
  ]);
});

test("a correction counts on its day; one before the start or after the last counted day does not", () => {
  const corrections: BalanceCorrection[] = [
    { id: "a", day: "2026-11-01", minutes: 600, note: "Before the start" },
    { id: "b", day: "2026-11-03", minutes: -1200, note: "Paid out" },
    { id: "c", day: "2026-11-03", minutes: 60, note: "HR correction" },
    { id: "d", day: "2026-11-09", minutes: 300, note: "Later" },
  ];
  const worked = new Map([
    ["2026-11-02", 504],
    ["2026-11-03", 504],
  ]);
  expect(
    balances({ corrections, worked, start: { firstDay: "2026-11-02", openingMinutes: 1500, note: null }, through: "2026-11-03" }),
  ).toEqual([
    ["2026-11-02", 1500],
    ["2026-11-03", 360],
  ]);
});

test("the balance today adds today's corrections to the last counted day, and not tomorrow's", () => {
  const start = { firstDay: "2026-11-02", openingMinutes: 0, note: null };
  const corrections: BalanceCorrection[] = [
    { id: "a", day: "2026-11-26", minutes: -600, note: "Paid out today" },
    { id: "b", day: "2026-11-27", minutes: -300, note: "Tomorrow" },
  ];
  const days = balanceDays(input({ start, worked: new Map([["2026-11-25", 1000]]), through: "2026-11-25" }));
  const last = days.at(-1)!.balanceMinutes;
  expect(balanceOn(start, days, corrections, "2026-11-26")).toBe(last - 600);
});

test("a working day without time or time off is pointed out until it is said to be right", () => {
  const timeOff = [off("1", "2026-11-03"), off("2", "2026-11-04", { portion: "half" })];
  const worked = new Map([
    ["2026-11-02", 504],
    ["2026-11-06", 30],
  ]);
  const days = balanceDays(input({ timeOff, worked }));
  // Tue is a day off and the weekend has no hours; Wed (half off) and Thu have hours and no time.
  expect(daysWithoutTime(days, new Set()).map((day) => day.day)).toEqual(["2026-11-04", "2026-11-05"]);
  expect(daysWithoutTime(days, new Set(["2026-11-05"])).map((day) => day.day)).toEqual(["2026-11-04"]);
});
