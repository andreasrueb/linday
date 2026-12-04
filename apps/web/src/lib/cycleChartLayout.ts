import { isInterval, startOfDay, type WorkdayPlan } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import type { ChartEntry, ChartRunning } from "@/data/Reads";
import { formatHours, formatTimeOfDay } from "@/lib/schedule";
import { linearTicks } from "./chartScale";
import type { EstimateStep, PlotEntry, Point } from "./cycleChartMath";
import { formatMinutes } from "./format";

/*
 * Where the day chart puts things: its size, the hours and minutes its axes
 * span, their ticks and labels, and its name. Pure: the chart draws what it
 * returns in plain SVG.
 */

/** The ribbon of the day's work under the plot: its gap to the plot and to the hours below, and its height. */
export const RIBBON = { gap: 4, height: 18 } as const;
/**
 * Whether a ribbon block `width` pixels wide shows `label`: when at least 8
 * of its characters fit, or all of a shorter one; the rest is cut with an
 * ellipsis. Fewer would be a stub that names nothing.
 */
export const showsRibbonLabel = (label: string, width: number): boolean => {
  // About 5.6 pixels a character at the ribbon's size, and 10 of padding and border.
  const fits = Math.floor((width - 10) / 5.6);
  return fits >= Math.min(label.length, 8);
};

/** The space the ribbon takes between the plot and the hours. */
const RIBBON_SPACE = 2 * RIBBON.gap + RIBBON.height;

export const CHART_HEIGHT = 208 + RIBBON_SPACE;
export const MARGIN = { top: 16, right: 12, bottom: 32 + RIBBON_SPACE, left: 36 } as const;

/** The hours kept right of the lines' end for their readout. */
const READOUT_ROOM = 1.5;

/** The hours of a day without hours, before the margin: 9 to 5. */
const PLAIN_DAY = { startHour: 9, endHour: 17 } as const;

interface ChartBounds {
  readonly minHour: number;
  readonly maxHour: number;
  /** The top of the minutes axis, a whole hour. */
  readonly maxMinutes: number;
}

/**
 * The hours and minutes the chart spans. Across: the working day (9 to 5 on
 * a day without hours) with an hour either side, in whole hours, widened to
 * any tracked time and, today, the time now, with an hour and a half right
 * of where the lines end for their readout; never past midnight either way.
 * Up: at least 10 hours and two hours above the day's hours, for overtime,
 * and every line.
 */
export const chartBounds = (input: {
  readonly tracked: ReadonlyArray<Point>;
  readonly estimated: ReadonlyArray<Point>;
  readonly avgCurve: ReadonlyArray<Point>;
  readonly isToday: boolean;
  readonly nowHour: number;
  readonly plan: WorkdayPlan | null;
}): ChartBounds => {
  const { tracked, estimated, avgCurve, plan } = input;
  const startHour = plan === null ? PLAIN_DAY.startHour : plan.startMinutes / 60;
  const endHour = plan === null ? PLAIN_DAY.endHour : plan.endMinutes / 60;
  let minHour = Math.floor(startHour) - 1;
  let maxHour = Math.ceil(endHour) + 1;
  for (const p of tracked) minHour = Math.min(minHour, Math.floor(p.x));
  const end = Math.max(tracked.at(-1)?.x ?? Number.NEGATIVE_INFINITY, input.isToday ? input.nowHour : Number.NEGATIVE_INFINITY);
  if (end > Number.NEGATIVE_INFINITY) maxHour = Math.max(maxHour, Math.ceil(end + READOUT_ROOM));

  const targetMinutes = plan?.targetMinutes ?? 0;
  let maxMinutes = Math.max(10 * 60, targetMinutes + 120);
  for (const p of [...tracked, ...estimated, ...avgCurve]) maxMinutes = Math.max(maxMinutes, p.y);
  return { minHour: Math.max(0, minHour), maxHour: Math.min(24, maxHour), maxMinutes: Math.ceil(maxMinutes / 60) * 60 };
};

/** The space of one line of the readout at the lines' ends. */
export const READOUT_LINE = 14;

/**
 * Where the readout at the lines' ends goes: its lines' baselines (tracked,
 * the difference between, estimated), level with their line's end where
 * there is room, else pushed apart around the middle; and its side, right
 * of the ends unless `width` pixels do not fit before the plot's edge.
 */
export const readoutPlacement = (input: {
  readonly endX: number;
  readonly trackedY: number;
  readonly estimatedY: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly width: number;
}): {
  readonly x: number;
  readonly anchor: "start" | "end";
  readonly trackedY: number;
  readonly differenceY: number;
  readonly estimatedY: number;
} => {
  const GAP = 8;
  const right = input.endX + GAP + input.width <= input.innerWidth;
  const trackedAbove = input.trackedY <= input.estimatedY;
  const top = Math.min(input.trackedY, input.estimatedY);
  const bottom = Math.max(input.trackedY, input.estimatedY);
  const middle = (top + bottom) / 2;
  // Three lines: the upper end's name, the difference, the lower end's name.
  const upper = Math.max(READOUT_LINE / 2, Math.min(top, middle - READOUT_LINE));
  const lower = Math.min(input.innerHeight - 2, Math.max(bottom, upper + 2 * READOUT_LINE));
  const difference = (upper + lower) / 2;
  // Baselines sit a third of a line below the point they name.
  const base = (y: number) => y + 4;
  return {
    x: right ? input.endX + GAP : input.endX - GAP,
    anchor: right ? "start" : "end",
    trackedY: base(trackedAbove ? upper : lower),
    differenceY: base(difference),
    estimatedY: base(trackedAbove ? lower : upper),
  };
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
    plan.pause === null ? "" : `, break ${formatTimeOfDay(plan.pause.startMinutes)} to ${formatTimeOfDay(plan.pause.endMinutes)}`;
  return `Tracked time against ${formatHours(plan.targetMinutes)}, ${formatTimeOfDay(plan.startMinutes)} to ${formatTimeOfDay(plan.endMinutes % 1440)}${pause}`;
};

/** A task's time on the entries' day without a time of day: it used its estimate before the time on the clock. */
const unplacedMinutes = (entries: ReadonlyArray<ChartEntry>, taskId: string, day: string): number =>
  entries.reduce((sum, e) => (e.taskId === taskId && e.day === day && !isInterval(e) ? sum + e.durationMs / 60_000 : sum), 0);

/** Interval entries as the chart plots them; duration-only time has no place on a clock axis. */
export const toPlotEntries = (entries: ReadonlyArray<ChartEntry>): Array<PlotEntry> =>
  entries.flatMap((entry) =>
    isInterval(entry)
      ? [
          {
            taskId: entry.taskId,
            title: entry.title,
            done: entry.doneDay === entry.day,
            estimateMinutes: entry.estimateMinutes,
            estimateUsedMinutes: entry.trackedBeforeMs / 60_000 + unplacedMinutes(entries, entry.taskId, entry.day),
            startedAtMs: entry.startedAtMs,
            endedAtMs: entry.endedAtMs,
          },
        ]
      : [],
  );

/**
 * The running segment's part on `day`, as an open entry, with its task's
 * estimate. None when it started on an earlier day: it stopped at that day's
 * midnight.
 */
export const runningEntry = (
  running: ChartRunning | null,
  day: string,
  zone: DateTime.TimeZone,
  entries: ReadonlyArray<ChartEntry>,
): Array<PlotEntry> =>
  running === null || running.runningSinceMs < startOfDay(day, zone)
    ? []
    : [
        {
          taskId: running.taskId,
          title: running.title,
          done: false,
          estimateMinutes: running.estimateMinutes,
          estimateUsedMinutes: running.trackedBeforeMs / 60_000 + unplacedMinutes(entries, running.taskId, day),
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

/** Minutes as a duration to the nearest minute: "1h 30m". */
const minutesText = (minutes: number) => formatMinutes(Math.round(minutes) * 60);

/**
 * What a step of estimated progress says: on the chart, how much its task
 * finished under its estimate ("1h 30m under estimate", the panel's words
 * for the row's "\u22121h 30m"); in full, which task and against what.
 */
export const stepText = (step: EstimateStep): { readonly label: string; readonly name: string } => {
  const gained = minutesText(step.to - step.from);
  const estimate = minutesText(step.estimateMinutes);
  const against =
    step.leftMinutes < step.estimateMinutes
      ? `the ${minutesText(step.leftMinutes)} left of its ${estimate} estimate`
      : `its ${estimate} estimate`;
  return { label: `${gained} under estimate`, name: `${step.title} finished ${gained} under ${against}` };
};

/** A rectangle on the plot, in pixels from its top left. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A step's label: its height, its gap to the step, and the smallest step it is shown for, in minutes and pixels. */
export const STEP_LABEL = { height: 14, gap: 6, minMinutes: 15, minPixels: 8 } as const;

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Whether a line, left to right in pixels, runs through `box`: sampled every 2 pixels across it. */
const crosses = (line: ReadonlyArray<Point>, box: Box): boolean => {
  for (let x = box.left; x <= box.right; x += 2) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      if (x < a.x || x > b.x) continue;
      // A step straight up crosses all it spans.
      const low = a.x === b.x ? Math.min(a.y, b.y) : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
      const high = a.x === b.x ? Math.max(a.y, b.y) : low;
      if (high >= box.top && low <= box.bottom) return true;
    }
  }
  return false;
};

/**
 * Where the labels of the steps of estimated progress go, in pixels on the
 * plot (`null`: the step keeps only its marker). A step gets a label when it
 * is `STEP_LABEL.minMinutes` and `minPixels` high; the largest steps are
 * placed first, each in the first free place of: left of the step beside
 * its rise, right of it above its top, left of it above its top. A place is
 * free inside the plot, off every line and off every box `blocked` (the
 * readout, the breaks) and every label placed before it.
 */
export const placeStepLabels = (input: {
  readonly steps: ReadonlyArray<{
    readonly x: number;
    readonly top: number;
    readonly bottom: number;
    readonly minutes: number;
    readonly width: number;
  }>;
  readonly lines: ReadonlyArray<ReadonlyArray<Point>>;
  readonly blocked: ReadonlyArray<Box>;
  readonly innerWidth: number;
  readonly innerHeight: number;
}): Array<Box | null> => {
  const { height, gap } = STEP_LABEL;
  const taken = [...input.blocked];
  const placed: Array<Box | null> = input.steps.map(() => null);
  const order = input.steps.map((_, i) => i).sort((a, b) => input.steps[b]!.minutes - input.steps[a]!.minutes);
  for (const i of order) {
    const step = input.steps[i]!;
    if (step.minutes < STEP_LABEL.minMinutes || step.bottom - step.top < STEP_LABEL.minPixels) continue;
    const box = (left: number, top: number): Box => ({ left, top, right: left + step.width, bottom: top + height });
    const beside =
      step.bottom - step.top >= height ? [box(step.x - gap - step.width, (step.top + step.bottom - height) / 2)] : [];
    const candidates = [
      ...beside,
      box(step.x + gap, step.top - gap - height),
      box(step.x - gap - step.width, step.top - gap - height),
    ];
    const free = candidates.find(
      (c) =>
        c.left >= 0 &&
        c.right <= input.innerWidth &&
        c.top >= 0 &&
        c.bottom <= input.innerHeight &&
        !taken.some((t) => overlaps(c, t)) &&
        !input.lines.some((line) => crosses(line, c)),
    );
    if (free !== undefined) {
      placed[i] = free;
      taken.push(free);
    }
  }
  return placed;
};
