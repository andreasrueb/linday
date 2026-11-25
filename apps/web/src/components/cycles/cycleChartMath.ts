import type { WorkdayPlan } from "@linday/shared";
import * as DateTime from "effect/DateTime";

/** A piece of tracked time as the chart plots it. */
export interface PlotEntry {
  readonly taskId: string;
  /** Whether the task was finished on the charted day. */
  readonly done: boolean;
  readonly estimateMinutes: number | null;
  readonly startedAtMs: number;
  /** `null` while it runs. */
  readonly endedAtMs: number | null;
}

export type Point = { x: number; y: number };

interface NormalizedEntry {
  taskId: string;
  done: boolean;
  estimateMinutes: number | null;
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

const inZone = (ms: number, zone: DateTime.TimeZone): DateTime.Zoned =>
  DateTime.makeZonedUnsafe(ms, { timeZone: zone });

function resolveEntryEnd(
  entry: PlotEntry,
  isToday: boolean,
  now: DateTime.Zoned,
): { endAt: DateTime.Zoned; isClosed: boolean } {
  if (entry.endedAtMs !== null) return { endAt: inZone(entry.endedAtMs, now.zone), isClosed: true };
  if (isToday) return { endAt: now, isClosed: false };
  return { endAt: inZone(entry.startedAtMs, now.zone), isClosed: false };
}

/**
 * Entries as hours of the day in `now`'s time zone. Overlapping entries are
 * laid end to end, so the chart never counts the same time twice.
 */
export function normalizeOverlappingEntries(
  entries: PlotEntry[],
  isToday: boolean,
  now: DateTime.Zoned,
): NormalizedEntry[] {
  if (entries.length === 0) return [];

  const sorted = [...entries].sort((a, b) => a.startedAtMs - b.startedAtMs);

  const normalized: NormalizedEntry[] = [];
  let cursorHour = Number.NEGATIVE_INFINITY;

  for (const entry of sorted) {
    const startAt = inZone(entry.startedAtMs, now.zone);
    const startHour = fractionalHour(startAt);
    const { endAt, isClosed } = resolveEntryEnd(entry, isToday, now);
    const durationMinutes = Math.max(
      0,
      (DateTime.toEpochMillis(endAt) - DateTime.toEpochMillis(startAt)) / 60000,
    );

    const normalizedStart = Math.max(startHour, cursorHour);
    const normalizedEnd = normalizedStart + durationMinutes / 60;

    normalized.push({
      taskId: entry.taskId,
      done: entry.done,
      estimateMinutes: entry.estimateMinutes,
      startHour: normalizedStart,
      endHour: normalizedEnd,
      durationMinutes,
      isClosed,
    });

    cursorHour = normalizedEnd;
  }

  return normalized;
}

/**
 * The pace of a day worked as the schedule has it: an hour worked per hour
 * from the usual start, flat during the usual break, up to the day's hours.
 */
export function pacePoints(plan: WorkdayPlan): Point[] {
  const start = { x: plan.startMinutes / 60, y: 0 };
  const end = { x: plan.endMinutes / 60, y: plan.targetMinutes };
  if (plan.pause === null) return [start, end];
  const workedBefore = plan.pause.startMinutes - plan.startMinutes;
  return [
    start,
    { x: plan.pause.startMinutes / 60, y: workedBefore },
    { x: plan.pause.endMinutes / 60, y: workedBefore },
    end,
  ];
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

export function computeCumulativeCurve(
  entries: PlotEntry[],
  isToday: boolean,
  now: DateTime.Zoned,
): Point[] {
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

export function interpolateCurve(curve: Point[], xVal: number): number {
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

export function computeEarnedValueCurve(
  entries: PlotEntry[],
  isToday: boolean,
  now: DateTime.Zoned,
): Point[] {
  const normalized = normalizeOverlappingEntries(entries, isToday, now);
  if (normalized.length === 0) return [];

  const itemActual = new Map<string, number>();
  const itemMeta = new Map<
    string,
    { done: boolean; estimateMinutes: number | null; lastEndHour: number }
  >();

  for (const entry of normalized) {
    itemActual.set(
      entry.taskId,
      (itemActual.get(entry.taskId) ?? 0) + entry.durationMinutes,
    );

    const existing = itemMeta.get(entry.taskId);
    if (existing) {
      if (entry.isClosed) {
        existing.lastEndHour = Math.max(existing.lastEndHour, entry.endHour);
      }
    } else {
      itemMeta.set(entry.taskId, {
        done: entry.done,
        estimateMinutes: entry.estimateMinutes,
        lastEndHour: entry.isClosed ? entry.endHour : -1,
      });
    }
  }

  const completionOffsets = new Map<string, { hour: number; delta: number }>();
  for (const [itemId, meta] of itemMeta) {
    if (
      !meta.done ||
      meta.estimateMinutes == null ||
      meta.estimateMinutes <= 0 ||
      meta.lastEndHour < 0
    ) {
      continue;
    }
    const actual = itemActual.get(itemId) ?? 0;
    completionOffsets.set(itemId, {
      hour: meta.lastEndHour,
      delta: meta.estimateMinutes - actual,
    });
  }

  const points: Point[] = [];
  let offset = 0;
  let realCumulative = 0;
  const appliedOffsets = new Set<string>();

  for (const entry of normalized) {
    points.push({ x: entry.startHour, y: realCumulative + offset });

    realCumulative += entry.durationMinutes;
    points.push({ x: entry.endHour, y: realCumulative + offset });

    const completion = completionOffsets.get(entry.taskId);
    if (
      completion &&
      !appliedOffsets.has(entry.taskId) &&
      entry.isClosed &&
      Math.abs(entry.endHour - completion.hour) < 0.001
    ) {
      offset += completion.delta;
      appliedOffsets.add(entry.taskId);
      points.push({ x: entry.endHour, y: realCumulative + offset });
    }
  }

  if (isToday && points.length > 0) {
    const nowHour = fractionalHour(now);
    const last = points.at(-1);
    if (last && last.x < nowHour) {
      points.push({ x: nowHour, y: realCumulative + offset });
    }
  }

  return points;
}
