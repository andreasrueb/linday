import * as DateTime from "effect/DateTime";
import { addDays } from "@/lib/time";

const localZone = DateTime.zoneMakeLocal();

/** An instant (epoch milliseconds) in the browser's time zone. */
const local = (ms: number) => DateTime.makeZonedUnsafe(ms, { timeZone: localZone });

/** A day (YYYY-MM-DD) at noon UTC, which formats as that calendar day in UTC. */
const calendarDay = (day: string) => DateTime.makeUnsafe(`${day}T12:00:00Z`);

/** "Today", "Tomorrow", "Yesterday", or e.g. "Mon, Nov 2", relative to `today`. */
export function formatDay(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return DateTime.formatUtc(calendarDay(day), {
    locale: "en-US",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** A day (YYYY-MM-DD) with its year, e.g. "Mon, Jan 4, 2027". */
export function formatDate(day: string): string {
  return DateTime.formatUtc(calendarDay(day), {
    locale: "en-US",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** The weekday of a day (YYYY-MM-DD), e.g. "Mon". */
export function formatWeekday(day: string): string {
  return DateTime.formatUtc(calendarDay(day), { locale: "en-US", weekday: "short" });
}

/** Parts of a day (YYYY-MM-DD) for compact labels, e.g. { month: "Nov", day: "2" }. */
export function dayParts(day: string): { month: string; day: string } {
  const date = calendarDay(day);
  return {
    month: DateTime.formatUtc(date, { locale: "en-US", month: "short" }),
    day: DateTime.formatUtc(date, { locale: "en-US", day: "numeric" }),
  };
}

/** e.g. "Nov 2", for an instant in local time. */
export function formatShortDate(ms: number): string {
  return DateTime.format(local(ms), { locale: "en-US", month: "short", day: "numeric" });
}

/** Local "HH:mm" of an instant. */
export function formatClock(ms: number): string {
  return DateTime.format(local(ms), {
    locale: "en-US",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** "Last synced Nov 24, 09:30", or that it never was; for the Linear and Everhour cards. */
export const lastSynced = (lastSyncAtMs: number | null): string =>
  lastSyncAtMs === null ? "Not synced yet" : `Last synced ${formatShortDate(lastSyncAtMs)}, ${formatClock(lastSyncAtMs)}`;

/** The local day (YYYY-MM-DD) of an instant. */
export function localDayOf(ms: number): string {
  return DateTime.formatIsoDate(local(ms));
}

/** "1 task", "3 tasks": a count read out with what it counts. */
export const formatTaskCount = (count: number): string => `${count} ${count === 1 ? "task" : "tasks"}`;

/** A duration in milliseconds, e.g. "1h 30m". */
export function formatMs(ms: number): string {
  return formatDuration(Math.floor(ms / 1000));
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (remainingMinutes === 0) return `${hours}h`;
  return `${hours}h ${remainingMinutes}m`;
}

/** A duration in whole minutes, rounded down, e.g. "0m" or "1h 30m": for totals that count minutes. */
export function formatMinutes(seconds: number): string {
  return seconds < 60 ? "0m" : formatDuration(seconds - (seconds % 60));
}

/**
 * An estimate, or what is left of one, e.g. "45m", "2h", "1h 16m", or "1d" for
 * a working day of `workdayMinutes`.
 */
export function formatEstimate(minutes: number | null, workdayMinutes: number): string {
  if (minutes === null) return "—";
  if (minutes === workdayMinutes) return "1d";
  return formatMinutes(minutes * 60);
}
