import * as DateTime from "effect/DateTime";

/** A piece of tracked time as the chart plots it. */
export interface PlotEntry {
  readonly taskId: string;
  readonly title: string;
  /** Whether the task was finished on the charted day. */
  readonly done: boolean;
  readonly estimateMinutes: number | null;
  /**
   * What of the estimate was used before the day's time on the clock: the
   * task's time on earlier days and its time on the day without a time of day.
   */
  readonly estimateUsedMinutes: number;
  readonly startedAtMs: number;
  /** `null` while it runs. */
  readonly endedAtMs: number | null;
}

export type Point = { x: number; y: number };

interface NormalizedEntry {
  taskId: string;
  title: string;
  done: boolean;
  estimateMinutes: number | null;
  estimateUsedMinutes: number;
  startHour: number;
  endHour: number;
  durationMinutes: number;
  isClosed: boolean;
}

/** The local clock time of `time` as hours, e.g. 9:30 is 9.5. */
function fractionalHour(time: DateTime.Zoned): number {
  const { hour, minute, second, millisecond } = DateTime.toParts(time);
  return hour + minute / 60 + second / 3600 + millisecond / 3600000;
}

const inZone = (ms: number, zone: DateTime.TimeZone): DateTime.Zoned => DateTime.makeZonedUnsafe(ms, { timeZone: zone });

function resolveEntryEnd(entry: PlotEntry, isToday: boolean, now: DateTime.Zoned): { endAt: DateTime.Zoned; isClosed: boolean } {
  if (entry.endedAtMs !== null) return { endAt: inZone(entry.endedAtMs, now.zone), isClosed: true };
  if (isToday) return { endAt: now, isClosed: false };
  return { endAt: inZone(entry.startedAtMs, now.zone), isClosed: false };
}

/**
 * Entries as hours of the day in `now`'s time zone. Overlapping entries are
 * laid end to end, so the chart never counts the same time twice.
 */
export function normalizeOverlappingEntries(entries: PlotEntry[], isToday: boolean, now: DateTime.Zoned): NormalizedEntry[] {
  if (entries.length === 0) return [];

  const sorted = [...entries].sort((a, b) => a.startedAtMs - b.startedAtMs);

  const normalized: NormalizedEntry[] = [];
  let cursorHour = Number.NEGATIVE_INFINITY;

  for (const entry of sorted) {
    const startAt = inZone(entry.startedAtMs, now.zone);
    const startHour = fractionalHour(startAt);
    const { endAt, isClosed } = resolveEntryEnd(entry, isToday, now);
    const durationMinutes = Math.max(0, (DateTime.toEpochMillis(endAt) - DateTime.toEpochMillis(startAt)) / 60000);

    const normalizedStart = Math.max(startHour, cursorHour);
    const normalizedEnd = normalizedStart + durationMinutes / 60;

    normalized.push({
      taskId: entry.taskId,
      title: entry.title,
      done: entry.done,
      estimateMinutes: entry.estimateMinutes,
      estimateUsedMinutes: entry.estimateUsedMinutes,
      startHour: normalizedStart,
      endHour: normalizedEnd,
      durationMinutes,
      isClosed,
    });

    cursorHour = normalizedEnd;
  }

  return normalized;
}

/** A stretch of the day in hours of the clock, e.g. 12:00 to 12:45 is 12 to 12.75. */
export interface HourSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * The pauses of the charted day: the gaps of a minute or more between its
 * tracked work. A break is not recorded; it is the time the timer was stopped.
 */
export function pauseSpans(entries: PlotEntry[], isToday: boolean, now: DateTime.Zoned): HourSpan[] {
  const spans: HourSpan[] = [];
  let workedUntil: number | null = null;
  for (const entry of normalizeOverlappingEntries(entries, isToday, now)) {
    if (workedUntil !== null && entry.startHour - workedUntil >= 1 / 60) {
      spans.push({ from: workedUntil, to: entry.startHour });
    }
    workedUntil = workedUntil === null ? entry.endHour : Math.max(workedUntil, entry.endHour);
  }
  return spans;
}

export function computeCumulativeCurve(entries: PlotEntry[], isToday: boolean, now: DateTime.Zoned): Point[] {
  const normalized = normalizeOverlappingEntries(entries, isToday, now);
  if (normalized.length === 0) return [];

  const points: Point[] = [];
  let cumulative = 0;

  for (const entry of normalized) {
    points.push({ x: entry.startHour, y: cumulative });
    cumulative += entry.durationMinutes;
    points.push({ x: entry.endHour, y: cumulative });
  }

  if (isToday && points.length > 0) {
    const nowHour = fractionalHour(now);
    const last = points.at(-1);
    if (last && last.x < nowHour) {
      points.push({ x: nowHour, y: cumulative });
    }
  }

  return points;
}

function interpolateCurve(curve: Point[], xVal: number): number {
  if (curve.length === 0) return 0;
  const first = curve[0]!;
  const last = curve[curve.length - 1]!;
  if (xVal <= first.x) return first.y;
  if (xVal >= last.x) return last.y;

  for (let i = 1; i < curve.length; i++) {
    const cur = curve[i]!;
    const prev = curve[i - 1]!;
    if (xVal <= cur.x) {
      if (cur.x === prev.x) return prev.y;
      const t = (xVal - prev.x) / (cur.x - prev.x);
      return prev.y + t * (cur.y - prev.y);
    }
  }

  return last.y;
}

/** The average cumulative curve of the days in `entries`, grouped by local day in `zone`. */
export function computeAverageCurve(entries: PlotEntry[], zone: DateTime.TimeZone): Point[] {
  if (entries.length === 0) return [];

  const byDay = new Map<string, PlotEntry[]>();
  for (const entry of entries) {
    const day = DateTime.formatIsoDate(inZone(entry.startedAtMs, zone));
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }

  const curves: Point[][] = [];
  for (const dayEntries of byDay.values()) {
    curves.push(computeCumulativeCurve(dayEntries, false, inZone(dayEntries[0]!.startedAtMs, zone)));
  }

  const sampleInterval = 5 / 60;
  const samplePoints: Point[] = [];

  for (let h = 0; h <= 24; h += sampleInterval) {
    let sum = 0;
    let count = 0;
    for (const curve of curves) {
      if (curve.length === 0) continue;
      sum += interpolateCurve(curve, h);
      count++;
    }
    if (count > 0) {
      samplePoints.push({ x: h, y: sum / count });
    }
  }

  return samplePoints;
}

/** The day's tracked time against the estimates it used up (`computeEstimateSeries`). */
export interface EstimateSeries {
  /** The time tracked, added up over the day. */
  readonly tracked: ReadonlyArray<Point>;
  /**
   * Estimated progress: how much of each task's estimate the day used, added
   * up. It rises with the work on a task until its estimate is used up, then
   * stays flat; a task finished under its estimate steps up to all of it at
   * the end of its last entry; a task without an estimate rises with its time.
   */
  readonly estimated: ReadonlyArray<Point>;
  /** The pieces of the tracked line where the task worked on was over its estimate. */
  readonly overRuns: ReadonlyArray<ReadonlyArray<Point>>;
  /** Where estimated progress steps up: a task finished under its estimate. */
  readonly steps: ReadonlyArray<EstimateStep>;
}

/** A step up of estimated progress: a task finished that day under what was left of its estimate. */
export interface EstimateStep {
  readonly taskId: string;
  readonly title: string;
  /** The hour it finished, and estimated progress before and after the step, in minutes. */
  readonly x: number;
  readonly from: number;
  readonly to: number;
  /** Its whole estimate, what of it was left when the day began, and its time on the day, in minutes. */
  readonly estimateMinutes: number;
  readonly leftMinutes: number;
  readonly trackedMinutes: number;
}

/** Time under a minute's thousandth is rounding, not work. */
const EPSILON = 1e-6;

/** A piece of work measured against what was left of its task's estimate when it began. */
interface BudgetedPiece {
  readonly entry: NormalizedEntry;
  /** `null` without an estimate. */
  readonly estimate: number | null;
  /** The estimate's minutes used before this piece. */
  readonly usedBefore: number;
  /** Its minutes within the estimate, and over it. */
  readonly within: number;
  readonly over: number;
  /** The hour its estimate ran out, its end when it did not. */
  readonly usedUpAt: number;
}

/** Each piece of the day against its task's estimate, in order: the one rule the lines and the ribbon share. */
function budgetedPieces(normalized: ReadonlyArray<NormalizedEntry>): BudgetedPiece[] {
  const used = new Map<string, number>();
  return normalized.map((entry) => {
    const estimate = entry.estimateMinutes !== null && entry.estimateMinutes > 0 ? entry.estimateMinutes : null;
    const usedBefore = used.get(entry.taskId) ?? entry.estimateUsedMinutes;
    const left = estimate === null ? Number.POSITIVE_INFINITY : Math.max(0, estimate - usedBefore);
    const within = Math.min(entry.durationMinutes, left);
    used.set(entry.taskId, usedBefore + entry.durationMinutes);
    return {
      entry,
      estimate,
      usedBefore,
      within,
      over: entry.durationMinutes - within,
      usedUpAt: entry.startHour + within / 60,
    };
  });
}

/**
 * The day's tracked line and its estimated progress (see `EstimateSeries`).
 * Overlapping entries are laid end to end as on the tracked line. Today both
 * run on, flat, to the time now.
 */
export function computeEstimateSeries(entries: PlotEntry[], isToday: boolean, now: DateTime.Zoned): EstimateSeries {
  const normalized = normalizeOverlappingEntries(entries, isToday, now);
  if (normalized.length === 0) return { tracked: [], estimated: [], overRuns: [], steps: [] };

  // Where each task finished that day steps up: its last closed entry.
  const finishedAt = new Map<string, number>();
  normalized.forEach((entry, i) => {
    if (entry.done && entry.isClosed) finishedAt.set(entry.taskId, i);
  });

  const tracked: Point[] = [];
  const estimated: Point[] = [];
  const overRuns: Point[][] = [];
  const steps: EstimateStep[] = [];
  const trackedOnDay = new Map<string, number>();
  let trackedSum = 0;
  let estimatedSum = 0;

  budgetedPieces(normalized).forEach(({ entry, estimate, usedBefore, within, over, usedUpAt }, i) => {
    tracked.push({ x: entry.startHour, y: trackedSum });
    estimated.push({ x: entry.startHour, y: estimatedSum });
    if (within > EPSILON && over > EPSILON) {
      tracked.push({ x: usedUpAt, y: trackedSum + within });
      estimated.push({ x: usedUpAt, y: estimatedSum + within });
    }
    trackedSum += entry.durationMinutes;
    estimatedSum += within;
    tracked.push({ x: entry.endHour, y: trackedSum });
    estimated.push({ x: entry.endHour, y: estimatedSum });
    if (over > EPSILON) {
      overRuns.push([
        { x: usedUpAt, y: trackedSum - over },
        { x: entry.endHour, y: trackedSum },
      ]);
    }

    trackedOnDay.set(entry.taskId, (trackedOnDay.get(entry.taskId) ?? 0) + entry.durationMinutes);

    if (estimate !== null && finishedAt.get(entry.taskId) === i) {
      const unused = estimate - usedBefore - entry.durationMinutes;
      if (unused > EPSILON) {
        steps.push({
          taskId: entry.taskId,
          title: entry.title,
          x: entry.endHour,
          from: estimatedSum,
          to: estimatedSum + unused,
          estimateMinutes: estimate,
          leftMinutes: Math.max(0, estimate - entry.estimateUsedMinutes),
          trackedMinutes: trackedOnDay.get(entry.taskId) ?? 0,
        });
        estimatedSum += unused;
        estimated.push({ x: entry.endHour, y: estimatedSum });
      }
    }
  });

  if (isToday) {
    const nowHour = fractionalHour(now);
    const last = tracked.at(-1);
    if (last !== undefined && last.x < nowHour) {
      tracked.push({ x: nowHour, y: trackedSum });
      estimated.push({ x: nowHour, y: estimatedSum });
    }
  }

  return { tracked, estimated, overRuns, steps };
}

/** Which line is above in a band between the two: the estimates ahead of the time, or the time over them. */
export type BandKind = "ahead" | "over";

/** A closed shape between the tracked line and estimated progress, on one side of them. */
export interface Band {
  readonly kind: BandKind;
  readonly points: ReadonlyArray<Point>;
}

/**
 * `curve` at `x`: from the left or the right, which differ where it steps
 * straight up; before its start its first value, after its end its last.
 */
function valueAt(curve: ReadonlyArray<Point>, x: number, side: "left" | "right"): number {
  const first = curve[0]!;
  const last = curve.at(-1)!;
  if (x < first.x) return first.y;
  if (x > last.x) return last.y;
  const at = curve.filter((p) => Math.abs(p.x - x) < EPSILON);
  if (at.length > 0) return side === "left" ? at[0]!.y : at.at(-1)!.y;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!;
    const b = curve[i]!;
    if (x > a.x && x < b.x) return a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return last.y;
}

/**
 * The area between the tracked line and estimated progress as closed shapes:
 * "ahead" where the estimates are above the time, "over" where the time is
 * above them, split where the lines cross. Less than a minute apart is none.
 */
export function gapBands(tracked: ReadonlyArray<Point>, estimated: ReadonlyArray<Point>): Band[] {
  if (tracked.length < 2 || estimated.length < 2) return [];
  const xs = [...new Set([...tracked, ...estimated].map((p) => p.x))].sort((a, b) => a - b);
  const bands: Band[] = [];
  let kind: BandKind | null = null;
  // The estimates' edge left to right, and the time's.
  let upper: Point[] = [];
  let lower: Point[] = [];
  const close = () => {
    if (kind !== null && upper.length >= 2) bands.push({ kind, points: [...upper, ...lower.reverse()] });
    kind = null;
    upper = [];
    lower = [];
  };
  const add = (next: BandKind, x0: number, e0: number, t0: number, x1: number, e1: number, t1: number) => {
    if (kind !== next) close();
    kind = next;
    // A start where the last piece did not end: estimated progress stepped up.
    const lastUpper = upper.at(-1);
    if (lastUpper === undefined || lastUpper.x !== x0 || lastUpper.y !== e0) upper.push({ x: x0, y: e0 });
    const lastLower = lower.at(-1);
    if (lastLower === undefined || lastLower.x !== x0 || lastLower.y !== t0) lower.push({ x: x0, y: t0 });
    upper.push({ x: x1, y: e1 });
    lower.push({ x: x1, y: t1 });
  };
  const apart = 1;
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    const e0 = valueAt(estimated, x0, "right");
    const t0 = valueAt(tracked, x0, "right");
    const e1 = valueAt(estimated, x1, "left");
    const t1 = valueAt(tracked, x1, "left");
    const d0 = e0 - t0;
    const d1 = e1 - t1;
    if (Math.abs(d0) < apart && Math.abs(d1) < apart) {
      close();
    } else if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
      const share = d0 / (d0 - d1);
      const xc = x0 + share * (x1 - x0);
      const yc = t0 + share * (t1 - t0);
      add(d0 > 0 ? "ahead" : "over", x0, e0, t0, xc, yc, yc);
      close();
      add(d1 > 0 ? "ahead" : "over", xc, yc, yc, x1, e1, t1);
    } else {
      add(d0 + d1 >= 0 ? "ahead" : "over", x0, e0, t0, x1, e1, t1);
    }
  }
  close();
  return bands;
}

/** What a block of the ribbon under the chart stands for. */
export type RibbonKind = "within" | "over" | "none" | "break";

/** A block of the ribbon: a stretch of work on one task, within or over its estimate or without one, or a break. */
export interface RibbonBlock {
  readonly kind: RibbonKind;
  /** `null` for a break. */
  readonly taskId: string | null;
  readonly title: string;
  /** Hours of the clock, as the chart's lines have them. */
  readonly from: number;
  readonly to: number;
}

/**
 * The day's work on the clock as blocks, in order: each piece on its task,
 * split where its estimate ran out, as the tracked line changes colour there;
 * the breaks taken between them. Today the running piece ends now; on a
 * later day it has no length and no block.
 */
export function ribbonBlocks(entries: PlotEntry[], isToday: boolean, now: DateTime.Zoned): RibbonBlock[] {
  const blocks: RibbonBlock[] = [];
  let workedUntil: number | null = null;
  for (const { entry, estimate, within, over, usedUpAt } of budgetedPieces(normalizeOverlappingEntries(entries, isToday, now))) {
    // A piece without length, such as one left open seen from a later day, is no work and ends no break.
    if (entry.durationMinutes <= EPSILON) continue;
    if (workedUntil !== null && entry.startHour - workedUntil >= 1 / 60) {
      blocks.push({ kind: "break", taskId: null, title: "Break", from: workedUntil, to: entry.startHour });
    }
    workedUntil = workedUntil === null ? entry.endHour : Math.max(workedUntil, entry.endHour);
    const block = (kind: RibbonKind, from: number, to: number) =>
      blocks.push({ kind, taskId: entry.taskId, title: entry.title, from, to });
    if (estimate === null) {
      block("none", entry.startHour, entry.endHour);
      continue;
    }
    // A part under a minute is too thin to see or to name: it joins the rest of its piece.
    if (within >= 1 && over >= 1) {
      block("within", entry.startHour, usedUpAt);
      block("over", usedUpAt, entry.endHour);
    } else {
      block(over > within ? "over" : "within", entry.startHour, entry.endHour);
    }
  }
  return blocks;
}
