import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** Today's date (YYYY-MM-DD) in the current time zone. */
export const today: Effect.Effect<string, never, DateTime.CurrentTimeZone> = Effect.map(
  DateTime.nowInCurrentZone,
  DateTime.formatIsoDate,
);

/** Milliseconds from `now` until the next midnight in its zone (23 or 25 h around DST). */
export const millisUntilNextDay = (now: DateTime.Zoned): number =>
  Duration.toMillis(DateTime.distance(now, DateTime.add(DateTime.startOf(now, "day"), { days: 1 })));

/** The instant of local `time` (H:mm or HH:mm) on `day` in `zone`, or null if `time` is invalid. */
export const localTimeToMs = (day: string, time: string, zone: DateTime.TimeZone): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const [year, month, date] = day.split("-").map(Number);
  return DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year: year!, month: month!, day: date!, hour, minute },
      { timeZone: zone, adjustForTimeZone: true },
    ),
  );
};

/** Whether `day` (YYYY-MM-DD) lies before, on or after `today`. */
export const dayPhase = (day: string, today: string): "past" | "today" | "future" =>
  day === today ? "today" : day < today ? "past" : "future";

/** `day` (YYYY-MM-DD) moved by `days` calendar days. */
export const addDays = (day: string, days: number): string =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days }));

/** The Monday of the week `day` (YYYY-MM-DD) lies in. */
export const mondayOf = (day: string): string => {
  const weekDay = DateTime.getPartUtc(DateTime.makeUnsafe(`${day}T00:00:00Z`), "weekDay");
  return addDays(day, -((weekDay + 6) % 7));
};
