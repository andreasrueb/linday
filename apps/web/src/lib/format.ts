import * as DateTime from "effect/DateTime";
import { addDays } from "@/data/time";

const localZone = DateTime.zoneMakeLocal();

/** An ISO instant in the browser's time zone. */
const local = (iso: string) => DateTime.makeZonedUnsafe(iso, { timeZone: localZone });

/** A day (YYYY-MM-DD) at noon UTC, which formats as that calendar day in UTC. */
const calendarDay = (day: string) => DateTime.makeUnsafe(`${day}T12:00:00Z`);

/** "Today", "Tomorrow", "Yesterday", or e.g. "Mon, Nov 2", relative to `today`. */
export function formatCycleDate(cycleId: string, today: string): string {
  if (cycleId === today) return "Today";
  if (cycleId === addDays(today, 1)) return "Tomorrow";
  if (cycleId === addDays(today, -1)) return "Yesterday";
  return DateTime.formatUtc(calendarDay(cycleId), {
    locale: "en-US",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Parts of a day (YYYY-MM-DD) for compact labels, e.g. { month: "Nov", day: "2" }. */
export function dayParts(day: string): { month: string; day: string } {
  const date = calendarDay(day);
  return {
    month: DateTime.formatUtc(date, { locale: "en-US", month: "short" }),
    day: DateTime.formatUtc(date, { locale: "en-US", day: "numeric" }),
  };
}

/** e.g. "Nov 2", for an ISO instant in local time. */
export function formatShortDate(iso: string): string {
  return DateTime.format(local(iso), { locale: "en-US", month: "short", day: "numeric" });
}

/** Local "HH:mm" of an ISO instant. */
export function formatClock(iso: string): string {
  return DateTime.format(local(iso), {
    locale: "en-US",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** The local day (YYYY-MM-DD) of an ISO instant. */
export function localDayOf(iso: string): string {
  return DateTime.formatIsoDate(local(iso));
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

export function formatEstimate(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return `${minutes}m`;
  if (minutes === 480) return "1d";
  return `${minutes / 60}h`;
}
