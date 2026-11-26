import { useMemo } from "react";
import { useAtomValue } from "@effect/atom-react";
import { scheduleOn, targetMinutesOn, type TimeOff, workdayMinutesOf, type WorkSchedule } from "@linday/shared";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type EstimateOption, estimateOptions } from "@/lib/estimates";
import { type DayOff, dayOffOn } from "@/lib/timeOff";
import { timeOffAtom, workSchedulesAtom } from "./data";
import { useToday } from "./today";

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/** The saved versions of the work schedule; empty while loading and while the default applies. */
export function useWorkSchedules(): ReadonlyArray<WorkSchedule> {
  return AsyncResult.getOrElse(useAtomValue(workSchedulesAtom), () => NO_VERSIONS);
}

const NO_TIME_OFF: ReadonlyArray<TimeOff> = [];

/** The saved time off; empty while loading and when there is none. */
export function useTimeOff(): ReadonlyArray<TimeOff> {
  return AsyncResult.getOrElse(useAtomValue(timeOffAtom), () => NO_TIME_OFF);
}

/** The minutes to work on `day`, less its time off; 0 on a day without hours and on a day off. */
export function useDayTarget(day: string): number {
  return targetMinutesOn(useWorkSchedules(), day, useTimeOff());
}

/** The time off on `day` as the screens say it, or `null`. */
export function useDayOff(day: string): DayOff | null {
  const schedules = useWorkSchedules();
  const timeOff = useTimeOff();
  return useMemo(() => dayOffOn(schedules, day, timeOff), [schedules, day, timeOff]);
}

/** The length of a working day today, which "1d" in an estimate stands for. */
export function useWorkdayMinutes(): number {
  return workdayMinutesOf(scheduleOn(useWorkSchedules(), useToday()));
}

/** The estimates offered when setting one, with "1d" as long as a working day. */
export function useEstimateOptions(): ReadonlyArray<EstimateOption> {
  const workdayMinutes = useWorkdayMinutes();
  return useMemo(() => estimateOptions(workdayMinutes), [workdayMinutes]);
}
