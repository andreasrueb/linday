import { isInterval, startOfDay } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import type { ChartEntry, ChartRunning } from "@/data/Reads";

/*
 * How a day's tasks came out against their estimates: one result per task
 * worked on, for the rows under the day's chart, and the day's figures beside
 * it. Pure. A task worked on over several days counts its earlier time
 * against its estimate first: the day is measured against what was left.
 */

/** How a task stands against its estimate at the end of the day, or now. */
export type Outcome =
  /** Finished under what was left of its estimate. */
  | "under"
  /** More time than was left of its estimate, finished or not. */
  | "over"
  /** Finished within a minute of it. */
  | "on"
  /** Within its estimate, its timer running. */
  | "running"
  /** Within its estimate, not finished. */
  | "open"
  /** No estimate to compare with. */
  | "none";

export interface TaskResult {
  readonly taskId: string;
  readonly title: string;
  /** Its first time on the clock that day; `null` when it has only time without a time of day. */
  readonly firstStartMs: number | null;
  /**
   * Its time on the day, the running timer's part included, to the nearest
   * whole minute: the differences and the day's figures add up as shown.
   */
  readonly trackedMs: number;
  readonly estimateMinutes: number | null;
  /** What was left of the estimate when the day began; `null` without an estimate. */
  readonly leftMs: number | null;
  readonly done: boolean;
  readonly running: boolean;
  readonly outcome: Outcome;
  /** The time tracked less what was left of the estimate: above 0 over it, below under; 0 without an estimate. */
  readonly differenceMs: number;
}

/** Less than a minute either way is on the estimate. */
const MINUTE = 60_000;

const outcomeOf = (trackedMs: number, leftMs: number | null, done: boolean, running: boolean): Outcome => {
  if (leftMs === null) return "none";
  const difference = trackedMs - leftMs;
  if (difference >= MINUTE) return "over";
  if (done) return difference <= -MINUTE ? "under" : "on";
  return running ? "running" : "open";
};

interface Task {
  title: string;
  firstStartMs: number | null;
  trackedMs: number;
  estimateMinutes: number | null;
  trackedBeforeMs: number;
  done: boolean;
  running: boolean;
}

/**
 * One result per task with time on `day`, in the order they were first
 * started (time without a time of day last). The running timer counts up to
 * `nowMs` on the day it started, which is today.
 */
export function taskResults(input: {
  readonly entries: ReadonlyArray<ChartEntry>;
  readonly running: ChartRunning | null;
  readonly day: string;
  readonly isToday: boolean;
  readonly nowMs: number;
  readonly zone: DateTime.TimeZone;
}): ReadonlyArray<TaskResult> {
  const { entries, running, day, isToday, nowMs, zone } = input;
  const tasks = new Map<string, Task>();
  const taskOf = (taskId: string, base: Omit<Task, "firstStartMs" | "trackedMs" | "done" | "running">) => {
    const known = tasks.get(taskId);
    if (known !== undefined) return known;
    const task: Task = { ...base, firstStartMs: null, trackedMs: 0, done: false, running: false };
    tasks.set(taskId, task);
    return task;
  };
  const startedAt = (task: Task, ms: number) => {
    task.firstStartMs = task.firstStartMs === null ? ms : Math.min(task.firstStartMs, ms);
  };

  for (const entry of entries) {
    const task = taskOf(entry.taskId, {
      title: entry.title,
      estimateMinutes: entry.estimateMinutes,
      trackedBeforeMs: entry.trackedBeforeMs,
    });
    task.trackedMs += entry.durationMs;
    task.done = task.done || entry.doneDay === day;
    if (isInterval(entry)) startedAt(task, entry.startedAtMs);
  }
  if (running !== null && isToday && running.runningSinceMs >= startOfDay(day, zone)) {
    const task = taskOf(running.taskId, {
      title: running.title,
      estimateMinutes: running.estimateMinutes,
      trackedBeforeMs: running.trackedBeforeMs,
    });
    task.trackedMs += Math.max(0, nowMs - running.runningSinceMs);
    task.running = true;
    startedAt(task, running.runningSinceMs);
  }

  return [...tasks.entries()]
    .map(([taskId, { trackedMs: exactMs, ...task }]): TaskResult => {
      const trackedMs = Math.round(exactMs / MINUTE) * MINUTE;
      const leftMs =
        task.estimateMinutes === null || task.estimateMinutes <= 0
          ? null
          : Math.max(0, task.estimateMinutes * MINUTE - task.trackedBeforeMs);
      return {
        taskId,
        title: task.title,
        firstStartMs: task.firstStartMs,
        trackedMs,
        estimateMinutes: leftMs === null ? null : task.estimateMinutes,
        leftMs,
        done: task.done,
        running: task.running,
        outcome: outcomeOf(trackedMs, leftMs, task.done, task.running),
        differenceMs: leftMs === null ? 0 : trackedMs - leftMs,
      };
    })
    .sort((a, b) => (a.firstStartMs ?? Number.POSITIVE_INFINITY) - (b.firstStartMs ?? Number.POSITIVE_INFINITY));
}

/** The day's figures against its estimates, from the tasks that can be compared: finished, or over their estimate. */
export interface DaySummary {
  readonly under: { readonly count: number; readonly ms: number };
  readonly over: { readonly count: number; readonly ms: number };
  /** The time of the tasks compared, and what was left of their estimates. */
  readonly comparedTrackedMs: number;
  readonly comparedEstimateMs: number;
  /** How many tasks were compared; none leaves nothing to say. */
  readonly comparedCount: number;
}

export function daySummary(results: ReadonlyArray<TaskResult>): DaySummary {
  const compared = results.filter((r) => r.leftMs !== null && (r.done || r.outcome === "over"));
  const sum = (rs: ReadonlyArray<TaskResult>, f: (r: TaskResult) => number) => rs.reduce((total, r) => total + f(r), 0);
  const under = compared.filter((r) => r.outcome === "under");
  const over = compared.filter((r) => r.outcome === "over");
  return {
    under: { count: under.length, ms: sum(under, (r) => -r.differenceMs) },
    over: { count: over.length, ms: sum(over, (r) => r.differenceMs) },
    comparedTrackedMs: sum(compared, (r) => r.trackedMs),
    comparedEstimateMs: sum(compared, (r) => r.leftMs ?? 0),
    comparedCount: compared.length,
  };
}

/** The rows a closed list shows. */
export const ROW_LIMIT = 6;

/**
 * The rows shown while the list is folded, and those folded away: all of them
 * up to `limit`; past it the `limit - 1` furthest from their estimates (then
 * the longest), so the fold line takes the last place. Both keep their order.
 */
export function foldRows(
  results: ReadonlyArray<TaskResult>,
  limit: number = ROW_LIMIT,
): { readonly shown: ReadonlyArray<TaskResult>; readonly folded: ReadonlyArray<TaskResult> } {
  if (results.length <= limit) return { shown: results, folded: [] };
  const kept = new Set(
    [...results]
      .sort((a, b) => Math.abs(b.differenceMs) - Math.abs(a.differenceMs) || b.trackedMs - a.trackedMs)
      .slice(0, limit - 1)
      .map((r) => r.taskId),
  );
  return { shown: results.filter((r) => kept.has(r.taskId)), folded: results.filter((r) => !kept.has(r.taskId)) };
}

/** The end of the rows' shared scale: the longest time or estimate, up to a whole hour, at least one. */
export function rowScaleMs(results: ReadonlyArray<TaskResult>): number {
  const longest = Math.max(0, ...results.map((r) => Math.max(r.trackedMs, r.leftMs ?? 0)));
  return Math.max(1, Math.ceil(longest / 3_600_000)) * 3_600_000;
}
