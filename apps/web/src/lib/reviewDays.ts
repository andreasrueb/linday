import type { DayStat } from "@/data/Reads";
import { addDays } from "./time";

/** A day with nothing planned, tracked or done. */
const emptyDay = (day: string): DayStat => ({
  day,
  plannedTasks: 0,
  plannedMinutes: 0,
  workedTasks: 0,
  trackedMs: 0,
  completedTasks: 0,
});

/**
 * The days Review lists, oldest first: every day from the first with data up
 * to today, those without any as empty days, then the later days with data.
 * Without it a day shows only when it has rows, and a day without work has
 * rows only if linday ran on it (the day change carries tasks to it), so
 * which empty days showed depended on when the app was open.
 */
export const reviewDays = (days: ReadonlyArray<DayStat>, today: string): ReadonlyArray<DayStat> => {
  const sorted = days.toSorted((a, b) => a.day.localeCompare(b.day));
  const first = sorted[0];
  if (first === undefined || first.day > today) return sorted;
  const byDay = new Map(sorted.map((stat) => [stat.day, stat]));
  const listed: DayStat[] = [];
  for (let day = first.day; day <= today; day = addDays(day, 1)) listed.push(byDay.get(day) ?? emptyDay(day));
  return [...listed, ...sorted.filter((stat) => stat.day > today)];
};
