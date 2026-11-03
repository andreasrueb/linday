import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** The current instant as an ISO string, from the Effect `Clock`. */
export const nowIso: Effect.Effect<string> = Effect.map(DateTime.now, DateTime.formatIso);

/** Today's date (YYYY-MM-DD) in the current time zone. */
export const today: Effect.Effect<string, never, DateTime.CurrentTimeZone> = Effect.map(
  DateTime.nowInCurrentZone,
  DateTime.formatIsoDate,
);

/** Milliseconds from `now` until the next midnight in its zone (23 or 25 h around DST). */
export const millisUntilNextDay = (now: DateTime.Zoned): number =>
  Duration.toMillis(
    DateTime.distance(now, DateTime.add(DateTime.startOf(now, "day"), { days: 1 })),
  );

/** Whole seconds from `startedAt` to `endedAt` (ISO strings). */
export const secondsBetween = (startedAt: string, endedAt: string): number =>
  Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);

/** The ISO instant of local `time` (H:mm or HH:mm) on `day` in `zone`, or null if `time` is invalid. */
export const localTimeToIso = (
  day: string,
  time: string,
  zone: DateTime.TimeZone,
): string | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const [year, month, date] = day.split("-").map(Number);
  return DateTime.formatIso(
    DateTime.makeZonedUnsafe(
      { year: year!, month: month!, day: date!, hour, minute },
      { timeZone: zone, adjustForTimeZone: true },
    ),
  );
};

/** The last second of `day` in `zone`, as an ISO instant. */
export const endOfDayIso = (day: string, zone: DateTime.TimeZone): string =>
  DateTime.formatIso(
    DateTime.makeZonedUnsafe(`${day}T23:59:59`, { timeZone: zone, adjustForTimeZone: true }),
  );

/** Whether `cycleId` (YYYY-MM-DD) lies before, on or after `today`. */
export const cyclePhase = (cycleId: string, today: string): "past" | "today" | "future" =>
  cycleId === today ? "today" : cycleId < today ? "past" : "future";

/** `day` (YYYY-MM-DD) moved by `days` calendar days. */
export const addDays = (day: string, days: number): string =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days }));

/** Seconds tracked by `entries`, counting running ones up to `nowMillis`. */
export const trackedSeconds = (
  entries: ReadonlyArray<{ readonly startedAt: string; readonly endedAt: string | null; readonly durationSeconds: number | null }>,
  nowMillis: number,
): number =>
  entries.reduce(
    (sum, entry) =>
      sum +
      (entry.endedAt === null
        ? Math.max(0, Math.floor((nowMillis - Date.parse(entry.startedAt)) / 1000))
        : (entry.durationSeconds ?? 0)),
    0,
  );
