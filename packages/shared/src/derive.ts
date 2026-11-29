import type * as DateTime from "effect/DateTime";
import { nextMidnight, startOfDay } from "./calendar";
import type { TaskStatus } from "./model";

/*
 * Values derived at read time, defined once. Queries return the stored facts;
 * these turn them into what a screen shows.
 */

/**
 * Where a running segment ends as far as its time counts: now, or the first
 * midnight after it started. The timer stops there; the next command books it
 * so, even when the app noticed the new day late.
 */
export const runningEndMs = (runningSinceMs: number, nowMs: number, zone: DateTime.TimeZone): number =>
  Math.min(nowMs, nextMidnight(runningSinceMs, zone));

/** The time a running segment has tracked so far; 0 without one. */
export const runningMs = (runningSinceMs: number | null, nowMs: number, zone: DateTime.TimeZone): number =>
  runningSinceMs === null ? 0 : Math.max(0, runningEndMs(runningSinceMs, nowMs, zone) - runningSinceMs);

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
  const end = Math.min(runningEndMs(runningSinceMs, nowMs, zone), nextMidnight(dayStart, zone));
  return Math.max(0, end - start);
};

/** A stretch of time with both ends. */
export interface Span {
  readonly startedAtMs: number;
  readonly endedAtMs: number;
}

/**
 * The pauses of a day: the gaps between its stretches of tracked work, in
 * order. A break is not recorded; it is the time the timer was stopped. With
 * `untilMs` (now, on today) the time since the last work ended counts as a
 * pause in progress. Overlapping and touching stretches leave no gap.
 */
export const pausesOf = (work: ReadonlyArray<Span>, untilMs: number | null = null): Span[] => {
  const sorted = [...work].sort((a, b) => a.startedAtMs - b.startedAtMs);
  const pauses: Span[] = [];
  let coveredUntil: number | null = null;
  for (const span of sorted) {
    if (coveredUntil !== null && span.startedAtMs > coveredUntil) {
      pauses.push({ startedAtMs: coveredUntil, endedAtMs: span.startedAtMs });
    }
    coveredUntil = coveredUntil === null ? span.endedAtMs : Math.max(coveredUntil, span.endedAtMs);
  }
  if (coveredUntil !== null && untilMs !== null && untilMs > coveredUntil) {
    pauses.push({ startedAtMs: coveredUntil, endedAtMs: untilMs });
  }
  return pauses;
};

/** The total of `pausesOf`. */
export const pausedMs = (work: ReadonlyArray<Span>, untilMs: number | null = null): number =>
  pausesOf(work, untilMs).reduce((sum, pause) => sum + (pause.endedAtMs - pause.startedAtMs), 0);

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
