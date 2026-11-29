import type { WorkSchedule } from "@linday/shared";
import { workdayMinutesOn } from "./schedule";

export interface EstimateOption {
  readonly label: string;
  readonly value: number | null;
}

/** The estimates offered when setting one; `null` clears it. "1d" is a working day of the schedule. */
export const estimateOptions = (workdayMinutes: number): ReadonlyArray<EstimateOption> => [
  { label: "None", value: null },
  { label: "5m", value: 5 },
  { label: "30m", value: 30 },
  { label: "1h", value: 60 },
  { label: "2h", value: 120 },
  { label: "4h", value: 240 },
  { label: "1d", value: workdayMinutes },
];

/** The estimates offered on `day`, with "1d" as long as a working day under the saved versions. */
export const estimateOptionsOn = (versions: ReadonlyArray<WorkSchedule>, day: string): ReadonlyArray<EstimateOption> =>
  estimateOptions(workdayMinutesOn(versions, day));
