import * as DateTime from "effect/DateTime";

/*
 * Local calendar arithmetic. Days are half-open: a day runs from its local
 * midnight up to, not including, the next one, so 23- and 25-hour days around
 * daylight-saving changes are exact.
 */

const zoned = (ms: number, zone: DateTime.TimeZone) => DateTime.makeZonedUnsafe(ms, { timeZone: zone });

/** The local day (`YYYY-MM-DD`) of an instant. */
export const dayOf = (ms: number, zone: DateTime.TimeZone): string => DateTime.formatIsoDate(zoned(ms, zone));

/** The first local midnight strictly after `ms`. */
export const nextMidnight = (ms: number, zone: DateTime.TimeZone): number =>
  DateTime.toEpochMillis(DateTime.add(DateTime.startOf(zoned(ms, zone), "day"), { days: 1 }));

/** The instant `day` starts at in `zone`. */
export const startOfDay = (day: string, zone: DateTime.TimeZone): number =>
  DateTime.toEpochMillis(
    DateTime.startOf(DateTime.makeZonedUnsafe(`${day}T12:00:00`, { timeZone: zone, adjustForTimeZone: true }), "day"),
  );

export interface DaySegment {
  readonly day: string;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
}

/** `[startMs, endMs)` cut at every local midnight; empty when `endMs <= startMs`. */
export const splitAtMidnights = (startMs: number, endMs: number, zone: DateTime.TimeZone): DaySegment[] => {
  const segments: DaySegment[] = [];
  let start = startMs;
  while (start < endMs) {
    const end = Math.min(nextMidnight(start, zone), endMs);
    segments.push({ day: dayOf(start, zone), startedAtMs: start, endedAtMs: end });
    start = end;
  }
  return segments;
};
