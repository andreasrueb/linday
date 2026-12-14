import { expect, test } from "bun:test";
import type { DayStat } from "@/data/Reads";
import { reviewDays } from "./reviewDays";

const stat = (day: string, plannedTasks = 0, completedTasks = 0): DayStat => ({
  day,
  plannedTasks,
  plannedMinutes: 0,
  workedTasks: 0,
  trackedMs: 0,
  completedTasks,
});

test("no days with data list no day, not even today", () => {
  expect(reviewDays([], "2026-12-13")).toEqual([]);
});

test("the days without data up to today are listed empty, across a month's end", () => {
  expect(reviewDays([stat("2026-12-01", 2, 1), stat("2026-11-29", 3)], "2026-12-03")).toEqual([
    stat("2026-11-29", 3),
    stat("2026-11-30"),
    stat("2026-12-01", 2, 1),
    stat("2026-12-02"),
    stat("2026-12-03"),
  ]);
});

test("later days are listed only with data, after today", () => {
  expect(reviewDays([stat("2026-12-12", 1), stat("2026-12-16", 2)], "2026-12-13")).toEqual([
    stat("2026-12-12", 1),
    stat("2026-12-13"),
    stat("2026-12-16", 2),
  ]);
});

test("with data only after today, those days alone are listed", () => {
  expect(reviewDays([stat("2026-12-16", 2), stat("2026-12-15", 1)], "2026-12-13")).toEqual([
    stat("2026-12-15", 1),
    stat("2026-12-16", 2),
  ]);
});
