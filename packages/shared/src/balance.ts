import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { BalanceCorrection, BalanceStart, TimeOffEntry, WorkSchedule } from "./model";
import { scheduledMinutesOn, timeOffMinutesOn } from "./schedule";

/*
 * The overtime balance: from the day it starts, each day adds what was worked
 * less what was to be worked (the schedule's hours less time off), and a
 * correction adds its minutes on its day. Only days that are over count: the
 * caller passes the last of them (yesterday) as `through`.
 */

/** One counted day. */
export const BalanceDay = Schema.Struct({
  day: Schema.String,
  /** The schedule's hours, before time off. */
  scheduledMinutes: Schema.Number,
  offMinutes: Schema.Number,
  /** The hours to work: the schedule's less time off. */
  targetMinutes: Schema.Number,
  workedMinutes: Schema.Number,
  /** The corrections on the day, added up. */
  correctionMinutes: Schema.Number,
  /** The balance at the end of the day, its corrections included. */
  balanceMinutes: Schema.Number,
});
export type BalanceDay = typeof BalanceDay.Type;

/** The day after `day` (`YYYY-MM-DD`). */
export const nextDay = (day: string): string =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days: 1 }));

/** The day before `day` (`YYYY-MM-DD`). */
export const previousDay = (day: string): string =>
  DateTime.formatIsoDate(DateTime.subtract(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days: 1 }));

export interface BalanceInput {
  readonly start: BalanceStart;
  readonly corrections: ReadonlyArray<BalanceCorrection>;
  readonly versions: ReadonlyArray<WorkSchedule>;
  readonly timeOff: ReadonlyArray<TimeOffEntry>;
  /** Minutes worked by day; a day missing worked none. */
  readonly worked: ReadonlyMap<string, number>;
  /** The last day to count, usually yesterday. */
  readonly through: string;
}

/** Every day from the start up to `through`, both included; none when the start is later. */
export const balanceDays = (input: BalanceInput): BalanceDay[] => {
  const correctionsOn = new Map<string, number>();
  for (const correction of input.corrections) {
    correctionsOn.set(correction.day, (correctionsOn.get(correction.day) ?? 0) + correction.minutes);
  }
  const days: BalanceDay[] = [];
  let balance = input.start.openingMinutes;
  for (let day = input.start.firstDay; day <= input.through; day = nextDay(day)) {
    const scheduledMinutes = scheduledMinutesOn(input.versions, day);
    const offMinutes = timeOffMinutesOn(input.versions, day, input.timeOff);
    const targetMinutes = scheduledMinutes - offMinutes;
    const workedMinutes = input.worked.get(day) ?? 0;
    const correctionMinutes = correctionsOn.get(day) ?? 0;
    balance += workedMinutes - targetMinutes + correctionMinutes;
    days.push({ day, scheduledMinutes, offMinutes, targetMinutes, workedMinutes, correctionMinutes, balanceMinutes: balance });
  }
  return days;
};

/**
 * The balance as it stands on `today`: at the end of the last counted day,
 * with the corrections dated today, which need no day to be over. Today's
 * work joins once the day is over.
 */
export const balanceOn = (
  start: BalanceStart,
  days: ReadonlyArray<BalanceDay>,
  corrections: ReadonlyArray<BalanceCorrection>,
  today: string,
): number => {
  const counted = days.at(-1)?.balanceMinutes ?? start.openingMinutes;
  const todays = today >= start.firstDay ? corrections.filter((correction) => correction.day === today) : [];
  return counted + todays.reduce((sum, correction) => sum + correction.minutes, 0);
};

/**
 * Working days without any time and without time off, which count as a whole
 * day short: most likely a holiday or sick day missing at the source. Days
 * said to be right are left out.
 */
export const daysWithoutTime = (
  days: ReadonlyArray<BalanceDay>,
  checked: ReadonlySet<string>,
): BalanceDay[] => days.filter((day) => day.targetMinutes > 0 && day.workedMinutes === 0 && !checked.has(day.day));
