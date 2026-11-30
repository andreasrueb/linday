import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import type { Change } from "./changes";
import type { Command, Origin } from "./commands";
import { userOrigin } from "./commands";
import { type Context, decide, emptyContext, type Env, type TaskSnapshot } from "./decide";
import type { Task, TaskDay, TimeEntry } from "./model";
import type { RejectionReason } from "./rejection";

/* Test fixtures for `decide`. Not exported from the package. */

export const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");

/** Epoch milliseconds of a local Zurich time, e.g. `at("2026-11-03T09:00")`. */
export const at = (local: string): number =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: zone, adjustForTimeZone: true }));

export const minutes = (n: number) => n * 60_000;

export const task = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  description: null,
  estimateMinutes: null,
  position: 1000,
  status: "ready",
  runningSinceMs: null,
  doneAtMs: null,
  doneDay: null,
  createdAtMs: 0,
  updatedAtMs: 0,
  presence: "listed",
  ...overrides,
});

export const row = (taskId: string, day: string, overrides: Partial<TaskDay> = {}): TaskDay => ({
  taskId,
  day,
  kind: "planned",
  position: 1000,
  plannedMinutes: null,
  createdAtMs: 0,
  ...overrides,
});

export const interval = (id: string, taskId: string, from: string, to: string): TimeEntry => ({
  id,
  taskId,
  day: from.slice(0, 10),
  startedAtMs: at(from),
  endedAtMs: at(to),
  durationMs: at(to) - at(from),
  source: "timer",
});

export const snapshot = (t: Task, parts: Partial<Omit<TaskSnapshot, "task">> = {}): TaskSnapshot => ({
  task: t,
  days: [],
  entries: [],
  transitionDays: [],
  labelIds: [],
  ...parts,
});

/** A context holding `snapshots`; the running one is found from `runningSinceMs`. */
export const context = (snapshots: ReadonlyArray<TaskSnapshot>, parts: Partial<Context> = {}): Context => {
  const running = snapshots.find((s) => s.task.runningSinceMs !== null);
  const dayRows = new Map<string, TaskDay[]>();
  for (const s of snapshots) {
    for (const r of s.days) dayRows.set(r.day, [...(dayRows.get(r.day) ?? []), r]);
  }
  return {
    ...emptyContext,
    tasks: new Map(snapshots.map((s) => [s.task.id, s])),
    runningTaskId: running?.task.id ?? null,
    dayRows,
    entries: new Map(snapshots.flatMap((s) => s.entries.map((e) => [e.id, e] as const))),
    ...parts,
  };
};

export const env = (now: string, origin: Origin = userOrigin): Env => ({
  nowMs: at(now),
  zone,
  origin,
  idPrefix: "new",
});

export const changes = (command: Command, ctx: Context, e: Env): Change[] =>
  Result.match(decide(command, ctx, e), {
    onSuccess: (list) => list,
    onFailure: (error) => {
      throw new Error(`expected success, got ${error.reason._tag}`);
    },
  });

export const rejection = (command: Command, ctx: Context, e: Env): RejectionReason =>
  Result.match(decide(command, ctx, e), {
    onSuccess: () => {
      throw new Error("expected a rejection");
    },
    onFailure: (error) => error.reason,
  });
