import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import { linearTicks } from "./chartScale";
import { chartBounds, describePlan, hourTicks, offHours, runningEntry } from "./cycleChartLayout";

// Values d3-array 3.2.1's `ticks` returns for the same input.
test("ticks are the round values d3 picks: every two hours over a long day, and fractions over a small range", () => {
  expect(hourTicks(6, 23)).toEqual([6, 8, 10, 12, 14, 16, 18, 20, 22]);
  expect(hourTicks(0, 23)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
  expect(linearTicks(7.5, 23, 12)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  expect(linearTicks(-3.2, 4.7, 5)).toEqual([-2, 0, 2, 4]);
  expect(linearTicks(0, 0.03, 4)).toEqual([0, 0.01, 0.02, 0.03]);
  expect(linearTicks(10, 0, 5)).toEqual([10, 8, 6, 4, 2, 0]);
});

test("the chart widens for an early start, work past 11pm and today's time, and stands two hours above the day's hours", () => {
  const none = { todayCurve: [], earnedCurve: [], avgCurve: [], isToday: false, nowHour: 0 };
  expect(chartBounds({ ...none, planStartHour: 8, targetMinutes: 480 })).toEqual({
    minHour: 6,
    maxHour: 23,
    maxMinutes: 600,
  });
  expect(chartBounds({ ...none, planStartHour: 5, targetMinutes: 540 })).toEqual({
    minHour: 5,
    maxHour: 23,
    maxMinutes: 660,
  });
  // Work booked up to 23:15 on a past day.
  expect(chartBounds({ ...none, earnedCurve: [{ x: 23.25, y: 300 }], planStartHour: 8, targetMinutes: 480 })).toEqual({
    minHour: 6,
    maxHour: 24,
    maxMinutes: 600,
  });
  // Today at 23:30, the last work at 22:00, a week's average above the day's hours.
  expect(
    chartBounds({
      ...none,
      todayCurve: [{ x: 22, y: 700 }],
      avgCurve: [{ x: 12, y: 725 }],
      isToday: true,
      nowHour: 23.5,
      planStartHour: 8,
      targetMinutes: 480,
    }),
  ).toEqual({ minHour: 6, maxHour: 24, maxMinutes: 780 });
});

test("the chart is named by the day's hours and its break, the end past midnight on the clock", () => {
  expect(
    describePlan({ targetMinutes: 504, startMinutes: 480, endMinutes: 1029, pause: { startMinutes: 720, endMinutes: 765 } }),
  ).toBe("Tracked time against 8h 24m, 08:00 to 17:09, break 12:00 to 12:45");
  expect(describePlan({ targetMinutes: 480, startMinutes: 1200, endMinutes: 1500, pause: null })).toBe(
    "Tracked time against 8h, 20:00 to 01:00",
  );
  expect(describePlan(null)).toBe("Tracked time on a day without hours");
});

test("a running timer is open on the day it started, but not on the next: it stopped at midnight; the off hours cover a day without hours", () => {
  const zone = DateTime.zoneMakeOffset(0);
  const midnight = Date.UTC(2026, 10, 2);
  const running = { taskId: "t", title: "T", runningSinceMs: midnight - 3_600_000 };
  expect(runningEntry(running, "2026-11-01", zone)).toEqual([
    { taskId: "t", done: false, estimateMinutes: null, startedAtMs: midnight - 3_600_000, endedAtMs: null },
  ]);
  expect(runningEntry(running, "2026-11-02", zone)).toEqual([]);
  const x = (hour: number) => (hour - 6) * 10;
  expect(offHours(null, x, 170)).toEqual({ leftTo: 170, rightFrom: 170 });
  expect(offHours({ targetMinutes: 480, startMinutes: 300, endMinutes: 1440, pause: null }, x, 170)).toEqual({
    leftTo: 0,
    rightFrom: 170,
  });
});
