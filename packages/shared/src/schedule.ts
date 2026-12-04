import * as DateTime from "effect/DateTime";
import type { TimeOff, TimeOffEntry, Weekday, WorkSchedule } from "./model";
import { WEEKDAYS } from "./model";

/*
 * The work schedule: how long a working day is, and when its hours are done.
 * A schedule is a list of versions, each in force from its `effectiveFrom`
 * until the next one starts, so changing the hours never changes past days.
 */

const MINUTES_OF = {
  mon: "monMinutes",
  tue: "tueMinutes",
  wed: "wedMinutes",
  thu: "thuMinutes",
  fri: "friMinutes",
  sat: "satMinutes",
  sun: "sunMinutes",
} as const satisfies Record<Weekday, keyof WorkSchedule>;

/** The schedule when none is saved: 40 hours, Monday to Friday. */
export const DEFAULT_WORK_SCHEDULE: WorkSchedule = {
  effectiveFrom: "1970-01-01",
  monMinutes: 480,
  tueMinutes: 480,
  wedMinutes: 480,
  thuMinutes: 480,
  friMinutes: 480,
  satMinutes: 0,
  sunMinutes: 0,
  breakMinutes: 0,
  startMinutes: null,
  breakStartMinutes: null,
  fullTimeMinutes: null,
};

/** When a working day starts on the clock while the schedule does not say: 9:00. */
const DEFAULT_START_MINUTES = 540;

/** The weekday of a day (`YYYY-MM-DD`). */
export const weekdayOf = (day: string): Weekday => {
  const sundayFirst = DateTime.getPartUtc(DateTime.makeUnsafe(`${day}T00:00:00Z`), "weekDay");
  return WEEKDAYS[(sundayFirst + 6) % 7]!;
};

export const minutesOn = (schedule: WorkSchedule, weekday: Weekday): number => schedule[MINUTES_OF[weekday]];

/**
 * The version in force on `day`: the latest that starts on or before it. The
 * earliest version also covers the days before it, and the default applies
 * while nothing is saved.
 */
export const scheduleOn = (versions: ReadonlyArray<WorkSchedule>, day: string): WorkSchedule => {
  let earliest: WorkSchedule | undefined;
  let inForce: WorkSchedule | undefined;
  for (const version of versions) {
    if (earliest === undefined || version.effectiveFrom < earliest.effectiveFrom) earliest = version;
    if (version.effectiveFrom <= day && (inForce === undefined || version.effectiveFrom > inForce.effectiveFrom)) {
      inForce = version;
    }
  }
  return inForce ?? earliest ?? DEFAULT_WORK_SCHEDULE;
};

/** The minutes of `day` by the schedule alone, before time off; 0 on a day that is not a working day. */
export const scheduledMinutesOn = (versions: ReadonlyArray<WorkSchedule>, day: string): number =>
  minutesOn(scheduleOn(versions, day), weekdayOf(day));

const isWeekend = (day: string): boolean => {
  const weekday = weekdayOf(day);
  return weekday === "sat" || weekday === "sun";
};

/** The time off that covers `day`. */
export const timeOffOn = <A extends TimeOffEntry>(timeOff: ReadonlyArray<A>, day: string): A[] =>
  timeOff.filter((entry) => entry.startDay <= day && day <= entry.endDay && (entry.weekends === "include" || !isWeekend(day)));

/** The minutes one entry takes from a day of `scheduledMinutes`. */
const minutesOff = (entry: TimeOffEntry, scheduledMinutes: number): number =>
  entry.portion === "full"
    ? scheduledMinutes
    : entry.portion === "half"
      ? Math.round(scheduledMinutes / 2)
      : (entry.minutes ?? 0);

/**
 * The minutes of `day` that are off: its entries added up, and never more than
 * the day has by the schedule. A day without hours has nothing to take off.
 */
export const timeOffMinutesOn = (
  versions: ReadonlyArray<WorkSchedule>,
  day: string,
  timeOff: ReadonlyArray<TimeOffEntry>,
): number => {
  const scheduled = scheduledMinutesOn(versions, day);
  const off = timeOffOn(timeOff, day).reduce((sum, entry) => sum + minutesOff(entry, scheduled), 0);
  return Math.min(scheduled, off);
};

/**
 * The minutes to work on `day`: what the schedule says, less the time off. 0
 * on a day that is not a working day and on a day off.
 */
export const targetMinutesOn = (
  versions: ReadonlyArray<WorkSchedule>,
  day: string,
  timeOff: ReadonlyArray<TimeOffEntry>,
): number => scheduledMinutesOn(versions, day) - timeOffMinutesOn(versions, day, timeOff);

/** Why `entry` cannot be saved, or `null`. */
export const timeOffProblem = (entry: TimeOffEntry): string | null => {
  if (entry.endDay < entry.startDay) return `Time off ${entry.sourceId} ends before it starts.`;
  if (entry.portion === "hours" && entry.minutes === null) return `Time off ${entry.sourceId} is by the hour but has no minutes.`;
  if (entry.portion !== "hours" && entry.minutes !== null)
    return `Time off ${entry.sourceId} has minutes but is not by the hour.`;
  return null;
};

export const sameTimeOff = (a: TimeOff, b: TimeOff): boolean =>
  a.source === b.source &&
  a.sourceId === b.sourceId &&
  a.startDay === b.startDay &&
  a.endDay === b.endDay &&
  a.portion === b.portion &&
  a.minutes === b.minutes &&
  a.weekends === b.weekends &&
  a.kind === b.kind &&
  a.note === b.note;

/** The weekdays with hours, Monday first. */
export const workdaysOf = (schedule: WorkSchedule): Weekday[] => WEEKDAYS.filter((weekday) => minutesOn(schedule, weekday) > 0);

export const weeklyMinutesOf = (schedule: WorkSchedule): number =>
  WEEKDAYS.reduce((sum, weekday) => sum + minutesOn(schedule, weekday), 0);

/** The length of an average working day, which "1d" in an estimate stands for; 8 hours without working days. */
export const workdayMinutesOf = (schedule: WorkSchedule): number => {
  const days = workdaysOf(schedule).length;
  return days === 0 ? 480 : Math.round(weeklyMinutesOf(schedule) / days);
};

/**
 * A version with `weeklyMinutes` spread evenly over `workdays`. Minutes that
 * do not divide go to the first days, so the week adds up exactly. A day
 * holds at most 24 hours; what exceeds that is dropped.
 */
export const evenSchedule = (input: {
  readonly effectiveFrom: string;
  readonly weeklyMinutes: number;
  readonly workdays: ReadonlyArray<Weekday>;
  readonly breakMinutes: number;
  readonly startMinutes?: number | null;
  readonly breakStartMinutes?: number | null;
  readonly fullTimeMinutes?: number | null;
}): WorkSchedule => {
  const days = WEEKDAYS.filter((weekday) => input.workdays.includes(weekday));
  const base = days.length === 0 ? 0 : Math.floor(input.weeklyMinutes / days.length);
  const extra = days.length === 0 ? 0 : input.weeklyMinutes % days.length;
  const minutes = (weekday: Weekday) => {
    const index = days.indexOf(weekday);
    return index === -1 ? 0 : Math.min(1440, base + (index < extra ? 1 : 0));
  };
  return {
    effectiveFrom: input.effectiveFrom,
    monMinutes: minutes("mon"),
    tueMinutes: minutes("tue"),
    wedMinutes: minutes("wed"),
    thuMinutes: minutes("thu"),
    friMinutes: minutes("fri"),
    satMinutes: minutes("sat"),
    sunMinutes: minutes("sun"),
    breakMinutes: input.breakMinutes,
    startMinutes: input.startMinutes ?? null,
    breakStartMinutes: input.breakStartMinutes ?? null,
    fullTimeMinutes: input.fullTimeMinutes ?? null,
  };
};

/** Whether the week's hours are spread evenly over its working days. */
export const isEvenSchedule = (schedule: WorkSchedule): boolean => {
  const even = evenSchedule({
    effectiveFrom: schedule.effectiveFrom,
    weeklyMinutes: weeklyMinutesOf(schedule),
    workdays: workdaysOf(schedule),
    breakMinutes: schedule.breakMinutes,
  });
  return WEEKDAYS.every((weekday) => minutesOn(even, weekday) === minutesOn(schedule, weekday));
};

export const sameSchedule = (a: WorkSchedule, b: WorkSchedule): boolean =>
  a.effectiveFrom === b.effectiveFrom &&
  a.breakMinutes === b.breakMinutes &&
  a.startMinutes === b.startMinutes &&
  a.breakStartMinutes === b.breakStartMinutes &&
  a.fullTimeMinutes === b.fullTimeMinutes &&
  WEEKDAYS.every((weekday) => minutesOn(a, weekday) === minutesOn(b, weekday));

/** What is wrong with the times of a schedule, or `null` when they fit together. */
export const scheduleProblem = (schedule: WorkSchedule): string | null => {
  const { startMinutes, breakStartMinutes, breakMinutes } = schedule;
  if (breakStartMinutes === null) return null;
  if (breakMinutes === 0) return "A break with a start time needs a length.";
  if (startMinutes !== null && breakStartMinutes < startMinutes) return "The break starts before the day does.";
  if (breakStartMinutes + breakMinutes > 1440) return "The break runs past midnight.";
  return null;
};

/** A working day on the clock, in minutes after midnight. */
export interface WorkdayPlan {
  readonly startMinutes: number;
  /** When the day's hours are done if work goes on without a gap other than the break. */
  readonly endMinutes: number;
  readonly targetMinutes: number;
  /** The usual break, when the schedule says when it starts and that is before the hours are done. */
  readonly pause: { readonly startMinutes: number; readonly endMinutes: number } | null;
}

/** When `day` starts on the clock by the schedule (9:00 while none is set), also on a day without hours. */
export const usualStartMinutesOn = (versions: ReadonlyArray<WorkSchedule>, day: string): number =>
  scheduleOn(versions, day).startMinutes ?? DEFAULT_START_MINUTES;

/**
 * Where `day`'s hours lie on the clock by the schedule: from the usual start
 * (9:00 while none is set) for the day's hours, with the usual break between
 * if it has a start time. `null` on a day without hours. Without a start time
 * the break is not placed, so the day ends that much earlier on the clock.
 * Time off is not part of it: it has no time of day, so the day stays where
 * the schedule puts it, also on a day off.
 */
export const workdayPlanOn = (versions: ReadonlyArray<WorkSchedule>, day: string): WorkdayPlan | null => {
  const schedule = scheduleOn(versions, day);
  const targetMinutes = minutesOn(schedule, weekdayOf(day));
  if (targetMinutes === 0) return null;
  const startMinutes = schedule.startMinutes ?? DEFAULT_START_MINUTES;
  const breakStart = schedule.breakStartMinutes;
  const pause =
    breakStart !== null && schedule.breakMinutes > 0 && breakStart >= startMinutes && breakStart < startMinutes + targetMinutes
      ? { startMinutes: breakStart, endMinutes: Math.min(1440, breakStart + schedule.breakMinutes) }
      : null;
  const endMinutes = Math.min(1440, startMinutes + targetMinutes + (pause === null ? 0 : pause.endMinutes - pause.startMinutes));
  return { startMinutes, endMinutes, targetMinutes, pause };
};

/**
 * When the day's hours are done if work goes on from `nowMs`: the time still
 * to work, plus what is left of the usual break after the pauses taken so
 * far. Before the usual start of a day nothing was tracked on yet, work is
 * taken to begin at that start.
 * `null` once the hours are done, and on a day without hours.
 */
export const finishAtMs = (input: {
  readonly nowMs: number;
  readonly targetMinutes: number;
  readonly trackedMs: number;
  readonly breakMinutes: number;
  /** The time between tracked work on the day, a pause in progress included (`pausedMs`). */
  readonly pausedMs: number;
  /** The instant the day usually starts, when the schedule says so. */
  readonly startAtMs?: number | null;
}): number | null => {
  const remainingMs = input.targetMinutes * 60_000 - input.trackedMs;
  if (remainingMs <= 0) return null;
  const breakLeftMs = Math.max(0, input.breakMinutes * 60_000 - input.pausedMs);
  const notBegun = input.trackedMs === 0 && input.pausedMs === 0;
  const fromMs = notBegun ? Math.max(input.nowMs, input.startAtMs ?? input.nowMs) : input.nowMs;
  return fromMs + remainingMs + breakLeftMs;
};
