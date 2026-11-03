import * as DateTime from "effect/DateTime";
import type { CycleTimeEntry } from "@/lib/types";

export type Point = { x: number; y: number };

interface NormalizedEntry {
  cycleItemId: string;
  cycleItemStatus: string;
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

const inZone = (iso: string, zone: DateTime.TimeZone): DateTime.Zoned =>
  DateTime.makeZonedUnsafe(iso, { timeZone: zone });

function resolveEntryEnd(
  entry: CycleTimeEntry,
  isTodayCycle: boolean,
  now: DateTime.Zoned,
): { endAt: DateTime.Zoned; isClosed: boolean } {
  if (entry.endedAt) return { endAt: inZone(entry.endedAt, now.zone), isClosed: true };
  if (isTodayCycle) return { endAt: now, isClosed: false };
  return { endAt: inZone(entry.startedAt, now.zone), isClosed: false };
}

/**
 * Entries as hours of the day in `now`'s time zone. Overlapping entries are
 * laid end to end, so the chart never counts the same time twice.
 */
export function normalizeOverlappingEntries(
  entries: CycleTimeEntry[],
  isTodayCycle: boolean,
  now: DateTime.Zoned,
): NormalizedEntry[] {
  if (entries.length === 0) return [];

  const sorted = [...entries].sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const normalized: NormalizedEntry[] = [];
  let cursorHour = Number.NEGATIVE_INFINITY;

  for (const entry of sorted) {
    const startAt = inZone(entry.startedAt, now.zone);
    const startHour = fractionalHour(startAt);
    const { endAt, isClosed } = resolveEntryEnd(entry, isTodayCycle, now);
    const durationMinutes = Math.max(
      0,
      (DateTime.toEpochMillis(endAt) - DateTime.toEpochMillis(startAt)) / 60000,
    );

    const normalizedStart = Math.max(startHour, cursorHour);
    const normalizedEnd = normalizedStart + durationMinutes / 60;

    normalized.push({
      cycleItemId: entry.cycleItemId,
      cycleItemStatus: entry.cycleItemStatus,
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

export function computeCumulativeCurve(
  entries: CycleTimeEntry[],
  isTodayCycle: boolean,
  now: DateTime.Zoned,
): Point[] {
  const normalized = normalizeOverlappingEntries(entries, isTodayCycle, now);
  if (normalized.length === 0) return [];

  const points: Point[] = [];
  let cumulative = 0;

  for (const entry of normalized) {
    points.push({ x: entry.startHour, y: cumulative });
    cumulative += entry.durationMinutes;
    points.push({ x: entry.endHour, y: cumulative });
  }

  if (isTodayCycle && points.length > 0) {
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
export function computeAverageCurve(entries: CycleTimeEntry[], zone: DateTime.TimeZone): Point[] {
  if (entries.length === 0) return [];

  const byCycle = new Map<string, CycleTimeEntry[]>();
  for (const entry of entries) {
    const cid = DateTime.formatIsoDate(inZone(entry.startedAt, zone));
    const list = byCycle.get(cid) ?? [];
    list.push(entry);
    byCycle.set(cid, list);
  }

  if (byCycle.size === 0) return [];

  const curves: Point[][] = [];
  for (const dayEntries of byCycle.values()) {
    curves.push(computeCumulativeCurve(dayEntries, false, inZone(dayEntries[0]!.startedAt, zone)));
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
  entries: CycleTimeEntry[],
  isTodayCycle: boolean,
  now: DateTime.Zoned,
): Point[] {
  const normalized = normalizeOverlappingEntries(entries, isTodayCycle, now);
  if (normalized.length === 0) return [];

  const itemActual = new Map<string, number>();
  const itemMeta = new Map<
    string,
    { status: string; estimateMinutes: number | null; lastEndHour: number }
  >();

  for (const entry of normalized) {
    itemActual.set(
      entry.cycleItemId,
      (itemActual.get(entry.cycleItemId) ?? 0) + entry.durationMinutes,
    );

    const existing = itemMeta.get(entry.cycleItemId);
    if (existing) {
      if (entry.isClosed) {
        existing.lastEndHour = Math.max(existing.lastEndHour, entry.endHour);
      }
    } else {
      itemMeta.set(entry.cycleItemId, {
        status: entry.cycleItemStatus,
        estimateMinutes: entry.estimateMinutes,
        lastEndHour: entry.isClosed ? entry.endHour : -1,
      });
    }
  }

  const completionOffsets = new Map<string, { hour: number; delta: number }>();
  for (const [itemId, meta] of itemMeta) {
    if (
      meta.status !== "done" ||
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

    const completion = completionOffsets.get(entry.cycleItemId);
    if (
      completion &&
      !appliedOffsets.has(entry.cycleItemId) &&
      entry.isClosed &&
      Math.abs(entry.endHour - completion.hour) < 0.001
    ) {
      offset += completion.delta;
      appliedOffsets.add(entry.cycleItemId);
      points.push({ x: entry.endHour, y: realCumulative + offset });
    }
  }

  if (isTodayCycle && points.length > 0) {
    const nowHour = fractionalHour(now);
    const last = points.at(-1);
    if (last && last.x < nowHour) {
      points.push({ x: nowHour, y: realCumulative + offset });
    }
  }

  return points;
}
