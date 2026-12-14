import { expect, test } from "bun:test";
import { evenSchedule } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import type { BalanceData, EverhourRun } from "@/data/Reads";
import {
  balanceBefore,
  balanceOf,
  firstKnownDay,
  formatBalance,
  parseBalance,
  periodsOf,
  typedDay,
  workedByDay,
  workedTodayMinutes,
} from "./balance";

const hours42 = evenSchedule({
  effectiveFrom: "1970-01-01",
  weeklyMinutes: 2520,
  workdays: ["mon", "tue", "wed", "thu", "fri"],
  breakMinutes: 0,
});

const data = (parts: Partial<BalanceData>): BalanceData => ({
  start: { firstDay: "2026-11-02", openingMinutes: 0, note: null },
  corrections: [],
  checkedDays: [],
  worked: [],
  everhour: false,
  everhourTimeOff: false,
  everhourRuns: [],
  ...parts,
});

const day = (d: string, trackedMinutes: number, everhourMinutes: number | null = null) => ({
  day: d,
  trackedMs: trackedMinutes * 60_000,
  everhourSeconds: everhourMinutes === null ? null : everhourMinutes * 60,
});

test("with Everhour connected its total counts on the days it was read for, linday's time on the others", () => {
  const worked = [day("2026-11-02", 300, 504), day("2026-11-03", 480), day("2026-11-04", 120, 0)];
  expect([...workedByDay(data({ worked, everhour: true }))]).toEqual([
    ["2026-11-02", 504],
    ["2026-11-03", 480],
    ["2026-11-04", 0],
  ]);
  // Disconnected, Everhour's totals are left aside.
  expect([...workedByDay(data({ worked, everhour: false }))]).toEqual([
    ["2026-11-02", 300],
    ["2026-11-03", 480],
    ["2026-11-04", 120],
  ]);
});

test("linday knows the time from the first tracked day, or the first day Everhour was read for while connected", () => {
  const worked = [day("2026-10-30", 0, 0), day("2026-11-02", 0), day("2026-11-03", 60)];
  expect([firstKnownDay(data({ worked, everhour: true })), firstKnownDay(data({ worked })), firstKnownDay(data({}))]).toEqual([
    "2026-10-30",
    "2026-11-03",
    null,
  ]);
});

test("a balance is typed with or without a sign and read back as shown", () => {
  expect(["+18h 30m", "-4:15", "−2.5", "0", "18", "soon", ""].map(parseBalance)).toEqual([1110, -255, -150, 0, 1080, null, null]);
  expect([1110, -255, 0, 45].map(formatBalance)).toEqual(["+18h 30m", "−4h 15m", "0h", "+45m"]);
});

test("days before linday knows the time are counted as unknown, and later days without time are listed newest first", () => {
  // Started Mon 2 Nov; time known from Wed 4; Thu 5 and Fri 6 have none; today is Mon 9.
  const worked = [day("2026-11-04", 504)];
  const balance = balanceOf({ data: data({ worked, checkedDays: [] }), versions: [hours42], timeOff: [], today: "2026-11-09" })!;
  expect({
    minutes: balance.minutes,
    through: balance.through,
    unknown: balance.unknown,
    withoutTime: balance.withoutTime.map((d) => d.day),
  }).toEqual({
    minutes: -4 * 504,
    through: "2026-11-08",
    unknown: { knownFrom: "2026-11-04", workdays: 2, minutes: -2 * 504 },
    withoutTime: ["2026-11-06", "2026-11-05"],
  });
});

test("while linday knows no time at all, every counted working day is a day without time, none unknown", () => {
  const balance = balanceOf({ data: data({}), versions: [hours42], timeOff: [], today: "2026-11-04" })!;
  expect([balance.unknown, balance.withoutTime.map((d) => d.day)]).toEqual([null, ["2026-11-03", "2026-11-02"]]);
});

test("no start means no balance", () => {
  expect(balanceOf({ data: data({ start: null }), versions: [hours42], timeOff: [], today: "2026-11-09" })).toBe(null);
});

test("weeks and months add up their days, carry the balance at their end and hold their corrections", () => {
  // Fri 30 Oct to Tue 3 Nov: a week and a month change in five days.
  const worked = [day("2026-10-30", 534), day("2026-11-02", 474), day("2026-11-03", 564)];
  const corrections = [{ id: "c", day: "2026-11-02", minutes: -60, note: "Paid out" }];
  const balance = balanceOf({
    data: data({ start: { firstDay: "2026-10-30", openingMinutes: 100, note: null }, worked, corrections }),
    versions: [hours42],
    timeOff: [],
    today: "2026-11-04",
  })!;
  const rows = (by: "week" | "month") =>
    periodsOf(balance.days, balance.corrections, by).map((p) => [
      p.label,
      p.from,
      p.to,
      p.workMinutes,
      p.balanceMinutes,
      p.corrections.length,
    ]);
  expect([rows("week"), rows("month")]).toEqual([
    [
      ["Oct 26 to Nov 1", "2026-10-30", "2026-11-01", 30, 130, 0],
      ["Nov 2 to 8", "2026-11-02", "2026-11-03", 30, 100, 1],
    ],
    [
      ["October", "2026-10-30", "2026-10-31", 30, 130, 0],
      ["November", "2026-11-01", "2026-11-03", 30, 100, 1],
    ],
  ]);
  expect([balanceBefore(balance, "2026-10-30"), balanceBefore(balance, "2026-11-03")]).toEqual([100, 40]);
});

test("a date field counts only once it holds a full date from 2000 up to the latest day", () => {
  // Empty, a year typed digit by digit, a day that does not exist, after the latest, and two that count.
  expect(
    ["", "0002-10-26", "0202-10-26", "2026-02-30", "2026-11-27", "2026-11-26", "2000-01-01"].map((text) =>
      typedDay(text, "2026-11-26"),
    ),
  ).toEqual([null, null, null, null, null, "2026-11-26", "2000-01-01"]);
});

test("today's time counts as the balance will count it: Everhour's total while connected, plus the running timer", () => {
  // linday has 4h of its own today; Everhour has 8h24, time on tasks linday has no task for included.
  const worked = [day("2026-11-26", 240, 504)];
  const running = 25 * 60_000 + 59_000;
  expect([
    workedTodayMinutes(data({ worked, everhour: true }), "2026-11-26", running),
    workedTodayMinutes(data({ worked, everhour: false }), "2026-11-26", running),
    workedTodayMinutes(data({ worked, everhour: true }), "2026-11-27", 0),
  ]).toEqual([504 + 25, 240 + 25, 0]);
});

const run = (parts: Partial<EverhourRun> = {}): EverhourRun => ({
  day: "2026-11-26",
  // linday's timer moved 27 minutes before Everhour's: 09:00 and 09:27 UTC.
  startedAtMs: DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-26T09:00:00Z")),
  everhourStartedAt: "2026-11-26 09:27:00",
  bookedS: 3 * 3600 + 1620,
  closedS: 3 * 3600,
  ...parts,
});

test("today's time with Everhour counts the running timer's early part once: in Everhour's total when it was booked there", () => {
  // Everhour's total 5h 35m holds the 27 early minutes; linday's timer runs 28m 30s.
  const worked = [day("2026-11-26", 180, 335)];
  const running = 28 * 60_000 + 30_000;
  expect([
    workedTodayMinutes(data({ worked, everhour: true, everhourRuns: [run()] }), "2026-11-26", running),
    // The early part not booked yet: the total does not hold it, nothing is taken off.
    workedTodayMinutes(data({ worked, everhour: true, everhourRuns: [run({ bookedS: 3 * 3600 })] }), "2026-11-26", running),
    // A run Everhour books to yesterday (it ran across midnight): today's total holds none of it.
    workedTodayMinutes(data({ worked, everhour: true, everhourRuns: [run({ day: "2026-11-25" })] }), "2026-11-26", running),
    // Everhour's total not read for today: linday's own time holds none of the run.
    workedTodayMinutes(data({ worked: [day("2026-11-26", 180)], everhour: true, everhourRuns: [run()] }), "2026-11-26", running),
    // Not connected: linday's own time, the whole run.
    workedTodayMinutes(data({ worked, everhour: false, everhourRuns: [run()] }), "2026-11-26", running),
  ]).toEqual([336, 335 + 28, 335 + 28, 180 + 28, 180 + 28]);
});
