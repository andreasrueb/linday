import { isInterval, startOfDay, type WorkdayPlan } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import type { ChartEntry, RunningTimer } from "@/data/Reads";
import { formatHours, formatTimeOfDay } from "@/lib/schedule";
import { linearTicks } from "./chartScale";
import type { PlotEntry, Point } from "./cycleChartMath";

/*
 * Where the day chart puts things: its size, the hours and minutes its axes
 * span, their ticks and labels, and its name. Pure: the chart draws what it
 * returns in plain SVG.
 */

export const CHART_HEIGHT = 208;
export const MARGIN = { top: 16, right: 12, bottom: 32, left: 36 } as const;

/** The hours the chart spans at least: 6am to 11pm. */
export const DAY_START = 6;
const DAY_END = 23;

export interface ChartBounds {
  readonly minHour: number;
  readonly maxHour: number;
  /** The top of the minutes axis, a whole hour. */
  readonly maxMinutes: number;
}

/**
 * The hours and minutes the chart spans: 6am to 11pm, widened by an earlier
 * usual start and by work (or, today, the time) past the end; at least 10
 * hours high and two hours above the day's hours, for overtime.
 */
export const chartBounds = (input: {
  readonly todayCurve: ReadonlyArray<Point>;
  readonly earnedCurve: ReadonlyArray<Point>;
  readonly avgCurve: ReadonlyArray<Point>;
  readonly isToday: boolean;
  readonly nowHour: number;
  /** The hour the day usually starts at, `DAY_START` on a day without hours. */
  readonly planStartHour: number;
  readonly targetMinutes: number;
}): ChartBounds => {
  const { todayCurve, earnedCurve, avgCurve } = input;
  const minHour = Math.min(DAY_START, input.planStartHour);
  let maxHour = DAY_END;
  for (const p of todayCurve) maxHour = Math.max(maxHour, Math.ceil(p.x));
  for (const p of earnedCurve) maxHour = Math.max(maxHour, Math.ceil(p.x));
  if (input.isToday) maxHour = Math.max(maxHour, Math.ceil(input.nowHour));

  let maxMinutes = Math.max(10 * 60, input.targetMinutes + 120);
  for (const p of todayCurve) maxMinutes = Math.max(maxMinutes, p.y);
  for (const p of earnedCurve) maxMinutes = Math.max(maxMinutes, p.y);
  for (const p of avgCurve) maxMinutes = Math.max(maxMinutes, p.y);
  return { minHour, maxHour, maxMinutes: Math.ceil(maxMinutes / 60) * 60 };
};

/** The ticks of the minutes axis: every two hours from 0. */
export const minuteTicks = (maxMinutes: number): ReadonlyArray<number> => {
  const ticks: Array<number> = [];
  for (let minutes = 0; minutes <= maxMinutes; minutes += 120) ticks.push(minutes);
  return ticks;
};

/** The ticks of the hours axis: about one an hour, at most twelve. */
export const hourTicks = (minHour: number, maxHour: number): ReadonlyArray<number> =>
  linearTicks(minHour, maxHour, Math.min(Math.floor(maxHour - minHour), 12));

/** An hour as the axis labels it: "6am", "12pm". */
export const formatHourTick = (value: number): string => {
  const hour = ((Math.round(value) % 24) + 24) % 24;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${hour < 12 ? "am" : "pm"}`;
};

/** Minutes as the axis labels them, in whole hours: "2h". */
export const formatMinutesTick = (value: number): string => `${Math.round(value / 60)}h`;

/** The chart's name for assistive technology: the day's hours and where they lie on the clock. */
export const describePlan = (plan: WorkdayPlan | null): string => {
  if (plan === null) return "Tracked time on a day without hours";
  const pause =
    plan.pause === null
      ? ""
      : `, break ${formatTimeOfDay(plan.pause.startMinutes)} to ${formatTimeOfDay(plan.pause.endMinutes)}`;
  return `Tracked time against ${formatHours(plan.targetMinutes)}, ${formatTimeOfDay(plan.startMinutes)} to ${formatTimeOfDay(plan.endMinutes % 1440)}${pause}`;
};

/** Interval entries as the chart plots them; duration-only time has no place on a clock axis. */
export const toPlotEntries = (entries: ReadonlyArray<ChartEntry>): Array<PlotEntry> =>
  entries.flatMap((entry) =>
    isInterval(entry)
      ? [
          {
            taskId: entry.taskId,
            done: entry.doneDay === entry.day,
            estimateMinutes: entry.estimateMinutes,
            startedAtMs: entry.startedAtMs,
            endedAtMs: entry.endedAtMs,
          },
        ]
      : [],
  );

/**
 * The running segment's part on `day`, as an open entry. None when it started
 * on an earlier day: it stopped at that day's midnight.
 */
export const runningEntry = (running: RunningTimer | null, day: string, zone: DateTime.TimeZone): Array<PlotEntry> =>
  running === null || running.runningSinceMs < startOfDay(day, zone)
    ? []
    : [
        {
          taskId: running.taskId,
          done: false,
          estimateMinutes: null,
          startedAtMs: running.runningSinceMs,
          endedAtMs: null,
        },
      ];

/** Where the off hours lie across the plot: before the day's usual start and after its hours are done; all of a day without hours. */
export const offHours = (
  plan: WorkdayPlan | null,
  x: (hour: number) => number,
  innerWidth: number,
): { readonly leftTo: number; readonly rightFrom: number } => {
  const clampX = (hour: number) => Math.min(innerWidth, Math.max(0, x(hour)));
  return plan === null
    ? { leftTo: innerWidth, rightFrom: innerWidth }
    : { leftTo: clampX(plan.startMinutes / 60), rightFrom: clampX(plan.endMinutes / 60) };
};
