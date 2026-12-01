import {
  Day,
  type BalanceCorrection,
  type BalanceDay,
  balanceDays,
  balanceOn,
  type BalanceStart,
  daysWithoutTime,
  type TimeOffEntry,
  type WorkSchedule,
} from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { BalanceData } from "@/data/Reads";
import { runBookedSeconds } from "@/integrations/everhour/plan";
import { mondayOf } from "@/integrations/everhour/status";
import { formatHours, parseHours } from "@/lib/schedule";
import { addDays } from "@/lib/time";

/*
 * The overtime balance as the screens show it: which time counts on a day,
 * from when linday knows it, and the days grouped into weeks, months and
 * years. The rules themselves are in `@linday/shared` (`balanceDays`).
 */

/**
 * Minutes worked on each day. With Everhour connected its total counts for
 * every day it was read for, since Everhour is the source of truth for time
 * and also holds time booked outside linday; other days count linday's own.
 */
export const workedByDay = (data: BalanceData): Map<string, number> =>
  new Map(
    data.worked.map((row) => [
      row.day,
      data.everhour && row.everhourSeconds !== null
        ? Math.round(row.everhourSeconds / 60)
        : Math.round(row.trackedMs / 60_000),
    ]),
  );

/**
 * Minutes worked today so far, by the rule of `workedByDay` (Everhour's total
 * when it was read for today), plus the part of the timer running now
 * (`runningMs`, today's part) that the total does not hold. linday's own total
 * holds none of it. Everhour's holds the part before Everhour's timer started
 * once linday booked it (`runBookedSeconds`, a start moved earlier); the rest
 * is in Everhour's timer, which books it when it stops.
 */
export const workedTodayMinutes = (data: BalanceData, today: string, runningMs: number): number => {
  const row = data.worked.find((worked) => worked.day === today);
  const everhourTotal = data.everhour && row !== undefined && row.everhourSeconds !== null;
  const closed =
    row === undefined
      ? 0
      : everhourTotal && row.everhourSeconds !== null
        ? Math.round(row.everhourSeconds / 60)
        : Math.round(row.trackedMs / 60_000);
  const bookedMs = everhourTotal
    ? data.everhourRuns.filter((run) => run.day === today).reduce((sum, run) => sum + runBookedSeconds(run) * 1000, 0)
    : 0;
  return closed + Math.floor(Math.max(0, runningMs - bookedMs) / 60_000);
};

/**
 * The first day linday knows the time of: its first tracked time, or the
 * first day Everhour's total was read for. A day before it would count as
 * not worked at all, so the balance should not start earlier. `null` while
 * nothing is known.
 */
export const firstKnownDay = (data: BalanceData): string | null =>
  data.worked.find((row) => row.trackedMs > 0 || (data.everhour && row.everhourSeconds !== null))?.day ?? null;

/** "+3h 30m", "−45m" or "0h": the sign always shown, so it never depends on colour. */
export const formatBalance = (minutes: number): string =>
  minutes === 0 ? "0h" : `${minutes > 0 ? "+" : "−"}${formatHours(Math.abs(minutes))}`;

/** The word beside a balance. */
export const balanceWord = (minutes: number): string => (minutes > 0 ? "over" : minutes < 0 ? "short" : "even");

/**
 * A typed balance: hours as `parseHours` reads them, with an optional sign
 * ("+18h 30m", "-3:15", "−2.5"). 0 is a balance too. Null for anything else.
 */
export const parseBalance = (text: string): number | null => {
  const input = text.trim().replace(/^−/, "-");
  const negative = input.startsWith("-");
  const minutes = parseHours(input.replace(/^[+-]\s*/, ""));
  if (minutes === null) return null;
  return negative ? -minutes : minutes;
};

const isDay = Schema.is(Day);

/** The earliest day a date field takes; a year typed digit by digit passes through 0002 first. */
export const EARLIEST_DAY = "2000-01-01";

/**
 * A date field's value as a day, or `null` while it is not a full date
 * between 2000 and `latest`: empty, half typed, or a year still being typed.
 */
export const typedDay = (text: string, latest: string): string | null =>
  isDay(text) && text >= EARLIEST_DAY && text <= latest ? text : null;

export type Unknown = {
  /** The first day linday knows the time of. */
  readonly knownFrom: string;
  /** Working days counted before it, each as a whole day short. */
  readonly workdays: number;
  /** What they cost the balance. */
  readonly minutes: number;
};

export interface Balance {
  readonly start: BalanceStart;
  /** The counted days, from the start to yesterday. */
  readonly days: ReadonlyArray<BalanceDay>;
  /** The balance now: the counted days and today's corrections. */
  readonly minutes: number;
  /** The last counted day (yesterday). */
  readonly through: string;
  /** Working days without time or time off since linday knows the time, not said to be right, newest first. */
  readonly withoutTime: ReadonlyArray<BalanceDay>;
  /** Counted days before linday knows the time, or `null` when there are none. */
  readonly unknown: Unknown | null;
  readonly corrections: ReadonlyArray<BalanceCorrection>;
}

/** The balance from what is saved, or `null` while it has no start. */
export const balanceOf = (input: {
  readonly data: BalanceData;
  readonly versions: ReadonlyArray<WorkSchedule>;
  readonly timeOff: ReadonlyArray<TimeOffEntry>;
  readonly today: string;
}): Balance | null => {
  const { data, versions, timeOff, today } = input;
  if (data.start === null) return null;
  const start = data.start;
  const through = addDays(today, -1);
  const days = balanceDays({ start, corrections: data.corrections, versions, timeOff, worked: workedByDay(data), through });
  const knownFrom = firstKnownDay(data);
  return {
    start,
    days,
    minutes: balanceOn(start, days, data.corrections, today),
    through,
    // Days before linday knows the time are named once, as unknown, not one by one.
    withoutTime: daysWithoutTime(days, new Set(data.checkedDays))
      .filter((day) => knownFrom === null || day.day >= knownFrom)
      .reverse(),
    unknown: unknownBefore(days, knownFrom),
    corrections: data.corrections,
  };
};

/**
 * Counted working days before the first day linday knows the time of. While it
 * knows none at all there are none: every day then is a day without time.
 */
const unknownBefore = (days: ReadonlyArray<BalanceDay>, knownFrom: string | null): Unknown | null => {
  if (knownFrom === null) return null;
  const before = days.filter((day) => day.day < knownFrom && day.targetMinutes > 0);
  if (before.length === 0) return null;
  return {
    knownFrom,
    workdays: before.length,
    minutes: before.reduce((sum, day) => sum + day.workedMinutes - day.targetMinutes, 0),
  };
};

export const Grouping = Schema.Literals(["week", "month", "year"]);
export type Grouping = typeof Grouping.Type;

/** Some counted days added up: a week, a month or a year. */
export interface Period {
  /** The period's first day (a Monday, the 1st of a month, 1 January). */
  readonly key: string;
  readonly label: string;
  /** The first and last counted day in it. */
  readonly from: string;
  readonly to: string;
  readonly targetMinutes: number;
  readonly offMinutes: number;
  readonly workedMinutes: number;
  /** Worked less target, without corrections. */
  readonly workMinutes: number;
  /** The balance at the end of its last counted day. */
  readonly balanceMinutes: number;
  readonly days: ReadonlyArray<BalanceDay>;
  /** The corrections counted in it. */
  readonly corrections: ReadonlyArray<BalanceCorrection>;
}

const calendarDay = (day: string) => DateTime.makeUnsafe(`${day}T12:00:00Z`);
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  DateTime.formatUtc(calendarDay(day), { locale: "en-US", ...options });

const keyOf = (day: string, by: Grouping): string =>
  by === "week" ? mondayOf(day) : by === "month" ? `${day.slice(0, 7)}-01` : `${day.slice(0, 4)}-01-01`;

/** "Nov 23 to 29", "Oct 26 to Nov 1", "November", "2026". */
const periodLabel = (key: string, by: Grouping): string => {
  if (by === "year") return key.slice(0, 4);
  if (by === "month") return format(key, { month: "long" });
  const sunday = addDays(key, 6);
  const sameMonth = sunday.slice(0, 7) === key.slice(0, 7);
  return `${format(key, { month: "short", day: "numeric" })} to ${format(sunday, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
};

/** The counted days grouped into periods, earliest first. */
export const periodsOf = (
  days: ReadonlyArray<BalanceDay>,
  corrections: ReadonlyArray<BalanceCorrection>,
  by: Grouping,
): Period[] => {
  const groups = new Map<string, BalanceDay[]>();
  for (const day of days) {
    const key = keyOf(day.day, by);
    groups.set(key, [...(groups.get(key) ?? []), day]);
  }
  return [...groups].map(([key, list]): Period => {
    const from = list[0]!.day;
    const to = list.at(-1)!.day;
    const sum = (pick: (day: BalanceDay) => number) => list.reduce((total, day) => total + pick(day), 0);
    const targetMinutes = sum((day) => day.targetMinutes);
    const workedMinutes = sum((day) => day.workedMinutes);
    return {
      key,
      label: periodLabel(key, by),
      from,
      to,
      targetMinutes,
      offMinutes: sum((day) => day.offMinutes),
      workedMinutes,
      workMinutes: workedMinutes - targetMinutes,
      balanceMinutes: list.at(-1)!.balanceMinutes,
      days: list,
      corrections: corrections.filter((correction) => correction.day >= from && correction.day <= to),
    };
  });
};

/** The balance before `day`: at the end of the day before, or the opening balance before the first. */
export const balanceBefore = (balance: Balance, day: string): number => {
  let before = balance.start.openingMinutes;
  for (const counted of balance.days) {
    if (counted.day >= day) break;
    before = counted.balanceMinutes;
  }
  return before;
};

/** The years with counted days, latest first. */
export const yearsOf = (days: ReadonlyArray<BalanceDay>): string[] =>
  [...new Set(days.map((day) => day.day.slice(0, 4)))].reverse();
