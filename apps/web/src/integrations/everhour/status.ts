import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { addDays } from "@/lib/time";
import { parseEverhourStamp } from "./plan";

/*
 * What the status area in the top bar shows about Everhour, without network
 * or database: which state the pill is in, what Everhour's timer does for
 * linday's, and which days of the week are listed.
 */

/**
 * What Everhour's timer does for the timer running in linday.
 * `Starting`: the start is on its way. `Running`: Everhour's timer runs since
 * `sinceMs` (its own start, which may be later than linday's) and books to
 * `day`. `LindayOnly`: Everhour's timer does not run for it; its time goes as
 * a correction once it stops, unless the task has no Everhour task
 * (`unmatched`) or is never booked (`skipped`). `Stopping`: stopped in
 * linday, Everhour's timer still to stop.
 */
export const EverhourTimer = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Starting", { taskId: Schema.String, title: Schema.String }),
  Schema.TaggedStruct("Running", {
    taskId: Schema.String,
    title: Schema.String,
    everhourTaskName: Schema.NullOr(Schema.String),
    sinceMs: Schema.Number,
    day: Schema.String,
  }),
  Schema.TaggedStruct("LindayOnly", {
    taskId: Schema.String,
    title: Schema.String,
    why: Schema.Literals(["unmatched", "skipped", "notStarted"]),
  }),
  Schema.TaggedStruct("Stopping", {}),
]);
export type EverhourTimer = typeof EverhourTimer.Type;

/** Everhour's total of one day, and whether something on it needs the user. */
export const EverhourDay = Schema.Struct({ day: Schema.String, seconds: Schema.Number, flagged: Schema.Boolean });
export type EverhourDay = typeof EverhourDay.Type;

export const EverhourStatus = Schema.Struct({
  /** Whether the last sync reached Everhour. */
  reachable: Schema.Boolean,
  timer: EverhourTimer,
  /** Seconds of corrections not sent yet, on tasks that have an Everhour task. */
  toSendS: Schema.Number,
  /** Everhour's totals of this week's days, Monday first, as last read. */
  week: Schema.Array(EverhourDay),
});
export type EverhourStatus = typeof EverhourStatus.Type;

/** The task whose timer runs in linday, with its Everhour choice. */
export interface RunningTask {
  readonly id: string;
  readonly title: string;
  readonly runningSinceMs: number;
  readonly matchedBy: "key" | "picked" | "skipped" | null;
  readonly everhourTaskName: string | null;
}

/** A timer run as `everhour_timer_runs` holds it. */
export interface TimerRun {
  readonly taskId: string;
  readonly startedAtMs: number;
  readonly phase: "wanted" | "cancelled" | "running" | "stopping";
  readonly day: string | null;
  readonly startedAt: string | null;
}

export const timerOf = (running: RunningTask | null, runs: ReadonlyArray<TimerRun>): EverhourTimer => {
  if (running === null) return runs.some((run) => run.phase === "stopping") ? { _tag: "Stopping" } : { _tag: "Idle" };
  // A run switched to another Everhour task has a stopping run beside the new one.
  const own = runs.find(
    (run) =>
      run.taskId === running.id &&
      run.startedAtMs === running.runningSinceMs &&
      (run.phase === "running" || run.phase === "wanted"),
  );
  const task = { taskId: running.id, title: running.title };
  if (own?.phase === "running" && own.day !== null) {
    return {
      _tag: "Running",
      ...task,
      everhourTaskName: running.everhourTaskName,
      sinceMs: (own.startedAt === null ? null : parseEverhourStamp(own.startedAt)) ?? own.startedAtMs,
      day: own.day,
    };
  }
  if (own?.phase === "wanted") return { _tag: "Starting", ...task };
  return {
    _tag: "LindayOnly",
    ...task,
    why: running.matchedBy === null ? "unmatched" : running.matchedBy === "skipped" ? "skipped" : "notStarted",
  };
};

/** The Monday of the week `day` (YYYY-MM-DD) lies in. */
export const mondayOf = (day: string): string => {
  const weekDay = DateTime.getPartUtc(DateTime.makeUnsafe(`${day}T00:00:00Z`), "weekDay");
  return addDays(day, -((weekDay + 6) % 7));
};

/**
 * The days of today's week to list: Monday to Friday, and a weekend day only
 * when it has time or is today.
 */
export const weekDays = (
  today: string,
  secondsByDay: ReadonlyMap<string, number>,
  flagged: ReadonlySet<string>,
): ReadonlyArray<EverhourDay> => {
  const monday = mondayOf(today);
  const days: EverhourDay[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const day = addDays(monday, offset);
    const seconds = secondsByDay.get(day) ?? 0;
    if (offset < 5 || seconds > 0 || day === today) days.push({ day, seconds, flagged: flagged.has(day) });
  }
  return days;
};

/**
 * Seconds of a running Everhour timer that count for `day`: a run is in no
 * record until it stops, and is then booked to its start date.
 */
export const runningSeconds = (timer: EverhourTimer, day: string, nowMs: number): number =>
  timer._tag === "Running" && timer.day === day ? Math.max(0, Math.floor((nowMs - timer.sinceMs) / 1000)) : 0;

/**
 * How many things will not reach Everhour unless the user decides: refused
 * days, tasks waiting for an Everhour task, and a timer running on a task
 * without one (counted once when that task already waits).
 */
export const needsYouCount = (
  attention: { readonly refused: ReadonlyArray<unknown>; readonly unmatched: ReadonlyArray<{ readonly taskId: string }> },
  timer: EverhourTimer,
): number => {
  const timerWaits =
    timer._tag === "LindayOnly" &&
    timer.why === "unmatched" &&
    !attention.unmatched.some((task) => task.taskId === timer.taskId);
  return attention.refused.length + attention.unmatched.length + (timerWaits ? 1 : 0);
};

/** The state the pill in the top bar shows; one at a time, most urgent first. */
export type EverhourPill =
  | { readonly _tag: "Problem"; readonly message: string }
  | { readonly _tag: "Offline"; readonly toSendS: number }
  | { readonly _tag: "NeedsYou"; readonly count: number }
  | { readonly _tag: "Sending"; readonly toSendS: number }
  | { readonly _tag: "InSync" };

/**
 * While Everhour cannot be reached nothing goes out, which resolves itself;
 * any other error of the last sync (a refused key) is a problem for the user.
 * Both come before the decisions waiting for the user, and those before what
 * goes out by itself.
 */
export const pillOf = (input: {
  readonly lastError: string | null;
  readonly reachable: boolean;
  readonly needsYou: number;
  readonly toSendS: number;
  readonly timer: EverhourTimer;
}): EverhourPill => {
  if (!input.reachable) return { _tag: "Offline", toSendS: input.toSendS };
  if (input.lastError !== null) return { _tag: "Problem", message: input.lastError };
  if (input.needsYou > 0) return { _tag: "NeedsYou", count: input.needsYou };
  if (input.toSendS > 0 || input.timer._tag === "Starting" || input.timer._tag === "Stopping") {
    return { _tag: "Sending", toSendS: input.toSendS };
  }
  return { _tag: "InSync" };
};
