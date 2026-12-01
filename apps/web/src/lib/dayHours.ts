import {
  finishAtMs,
  isInterval,
  pausedMs,
  runningEndMs,
  scheduleOn,
  type Span,
  targetMinutesOn,
  type TimeEntry,
  type TimeOff,
  type WorkSchedule,
} from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import { formatClock, formatMinutes } from "./format";
import { formatHours, formatTimeOfDay } from "./schedule";
import { localTimeToMs } from "./time";
import { dayOffOn } from "./timeOff";

/**
 * A day's stretches of tracked work, for the breaks between them (`pausesOf`):
 * its entries with a time of day, and the timer running on it (`runningSinceMs`)
 * up to now, or the midnight in `zone` it stops at. The running timer reaches
 * to now, so only a stopped timer leaves a pause in progress.
 */
export const workSpans = (
  entries: ReadonlyArray<TimeEntry>,
  runningSinceMs: number | null,
  nowMs: number,
  zone: DateTime.TimeZone,
): ReadonlyArray<Span> => [
  ...entries.flatMap((entry) => (isInterval(entry) ? [{ startedAtMs: entry.startedAtMs, endedAtMs: entry.endedAtMs }] : [])),
  ...(runningSinceMs === null
    ? []
    : [{ startedAtMs: runningSinceMs, endedAtMs: Math.max(runningSinceMs, runningEndMs(runningSinceMs, nowMs, zone)) }]),
];

/**
 * A day's hours against its target (the schedule's hours less time off), the
 * breaks taken, and on today when the hours will be done if work goes on from
 * now, e.g. "30m of 8h 24m · 15m break · done by 17:09". A break is not
 * recorded: it is a gap between tracked work, and what is left of the usual
 * break gets shorter by every pause.
 */
export const dayHoursText = (input: {
  readonly day: string;
  readonly today: string;
  /** Time tracked on the day, the running timer included. */
  readonly trackedMs: number;
  /** The day's stretches of tracked work, the running timer's up to now (`workSpans`). */
  readonly work: ReadonlyArray<Span>;
  readonly nowMs: number;
  readonly versions: ReadonlyArray<WorkSchedule>;
  readonly timeOff: ReadonlyArray<TimeOff>;
  /** The zone the schedule's start time is read in. */
  readonly zone: DateTime.TimeZone;
}): string => {
  const { day, today, trackedMs, work, nowMs, versions, timeOff } = input;
  const targetMinutes = targetMinutesOn(versions, day, timeOff);
  // A day off has no hours either, but for another reason than a weekend.
  const dayOff = dayOffOn(versions, day, timeOff)?.fullDay === true;
  const { breakMinutes, startMinutes } = scheduleOn(versions, day);
  const startAtMs = startMinutes === null ? null : localTimeToMs(day, formatTimeOfDay(startMinutes), input.zone);

  const breakTakenMs = pausedMs(work);
  const tracked = formatMinutes(Math.floor(trackedMs / 1000));
  const finish =
    day === today
      ? finishAtMs({ nowMs, targetMinutes, trackedMs, breakMinutes, pausedMs: pausedMs(work, nowMs), startAtMs })
      : null;
  const overMs = trackedMs - targetMinutes * 60_000;

  return [
    targetMinutes === 0
      ? `${tracked} tracked · ${dayOff ? "day off" : "not a working day"}`
      : `${tracked} of ${formatHours(targetMinutes)}`,
    breakTakenMs >= 60_000 ? ` · ${formatMinutes(Math.floor(breakTakenMs / 1000))} break` : "",
    finish !== null ? ` · done by ${formatClock(finish)}` : "",
    targetMinutes > 0 && overMs >= 60_000 ? ` · ${formatMinutes(Math.floor(overMs / 1000))} over` : "",
  ].join("");
};
