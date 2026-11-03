import type * as DateTime from "effect/DateTime";
import { nextMidnight, startOfDay } from "./calendar";
import type { TaskStatus } from "./model";

/*
 * Values derived at read time, defined once. Queries return the stored facts;
 * these turn them into what a screen shows.
 */

/** The part of a running segment that falls on `day`, up to `nowMs`. */
export const runningMsOn = (
  runningSinceMs: number | null,
  day: string,
  nowMs: number,
  zone: DateTime.TimeZone,
): number => {
  if (runningSinceMs === null) return 0;
  const dayStart = startOfDay(day, zone);
  const start = Math.max(runningSinceMs, dayStart);
  const end = Math.min(nowMs, nextMidnight(dayStart, zone));
  return Math.max(0, end - start);
};

export interface DayStatusInput {
  /** The task's status now. */
  readonly status: TaskStatus;
  /** The target of the task's last transition on or before the day (`ready` if none). */
  readonly statusAsOfDay: TaskStatus;
  /** Closed time tracked on the day. */
  readonly trackedOnDayMs: number;
}

/**
 * A task's status as a board for `day` shows it: today and later the current
 * status; earlier days the status at the end of that day, with time typed in
 * afterwards counting as started.
 */
export const statusOnDay = (input: DayStatusInput, day: string, today: string): TaskStatus => {
  if (day >= today) return input.status;
  if (input.statusAsOfDay === "ready" && input.trackedOnDayMs > 0) return "started";
  return input.statusAsOfDay;
};

export type BoardColumn = "todo" | "inProgress" | "done";

/** Done when done on that day; In progress only for the running task on today's board; otherwise Todo. */
export const boardColumn = (
  status: TaskStatus,
  running: boolean,
  day: string,
  today: string,
): BoardColumn => {
  if (status === "done") return "done";
  if (running && day === today) return "inProgress";
  return "todo";
};
