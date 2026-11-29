import { finishAtMs, pausedMs, runningEndMs, scheduleOn, type Span } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import { useNow } from "@/atoms/clock";
import { useDayOff, useDayTarget, useWorkSchedules } from "@/atoms/schedule";
import { formatClock, formatMinutes } from "@/lib/format";
import { formatHours, formatTimeOfDay } from "@/lib/schedule";
import { localTimeToMs } from "@/lib/time";

const localZone = DateTime.zoneMakeLocal();

interface DayHoursProps {
  day: string;
  today: string;
  /** Time tracked on the day, the running timer included. */
  trackedMs: number;
  /** The day's closed stretches of tracked work. */
  work: ReadonlyArray<Span>;
  /** When the timer running on this day started, if one does. */
  runningSinceMs: number | null;
}

/**
 * A day's hours against its target (the schedule's hours less time off), the
 * breaks taken, and on today when the hours will be done if work goes on from now. A break is not recorded: it is
 * a gap between tracked work, and what is left of the usual break gets shorter
 * by every pause.
 */
export function DayHours({ day, today, trackedMs, work, runningSinceMs }: DayHoursProps) {
  const isToday = day === today;
  const targetMinutes = useDayTarget(day);
  // A day off has no hours either, but for another reason than a weekend.
  const dayOff = useDayOff(day)?.fullDay === true;
  const { breakMinutes, startMinutes } = scheduleOn(useWorkSchedules(), day);
  const startAtMs = startMinutes === null ? null : localTimeToMs(day, formatTimeOfDay(startMinutes), localZone);
  // The forecast moves with the clock while the hours are not done.
  const nowMs = useNow(isToday);

  // The running timer reaches to now (or the midnight it stops at), so only a
  // stopped timer leaves a pause in progress.
  const spans =
    runningSinceMs === null
      ? work
      : [...work, { startedAtMs: runningSinceMs, endedAtMs: Math.max(runningSinceMs, runningEndMs(runningSinceMs, nowMs, localZone)) }];
  const breakTakenMs = pausedMs(spans);
  const tracked = formatMinutes(Math.floor(trackedMs / 1000));
  const finish = isToday
    ? finishAtMs({ nowMs, targetMinutes, trackedMs, breakMinutes, pausedMs: pausedMs(spans, nowMs), startAtMs })
    : null;
  const overMs = trackedMs - targetMinutes * 60_000;

  return (
    <span className="tabular-nums">
      {targetMinutes === 0
        ? `${tracked} tracked · ${dayOff ? "day off" : "not a working day"}`
        : `${tracked} of ${formatHours(targetMinutes)}`}
      {breakTakenMs >= 60_000 && ` · ${formatMinutes(Math.floor(breakTakenMs / 1000))} break`}
      {finish !== null && ` · done by ${formatClock(finish)}`}
      {targetMinutes > 0 && overMs >= 60_000 && ` · ${formatMinutes(Math.floor(overMs / 1000))} over`}
    </span>
  );
}
