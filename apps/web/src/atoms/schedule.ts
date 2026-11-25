import { useMemo } from "react";
import { useAtomValue } from "@effect/atom-react";
import { scheduleOn, targetMinutesOn, workdayMinutesOf, type WorkSchedule } from "@linday/shared";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type EstimateOption, estimateOptions } from "@/lib/estimates";
import { workSchedulesAtom } from "./data";
import { useToday } from "./today";

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/** The saved versions of the work schedule; empty while loading and while the default applies. */
export function useWorkSchedules(): ReadonlyArray<WorkSchedule> {
  return AsyncResult.getOrElse(useAtomValue(workSchedulesAtom), () => NO_VERSIONS);
}

/** The minutes to work on `day`; 0 on a day without hours. */
export function useDayTarget(day: string): number {
  return targetMinutesOn(useWorkSchedules(), day);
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
