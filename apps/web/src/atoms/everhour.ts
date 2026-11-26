import * as Atom from "effect/reactivity/Atom";
import { EverhourSync } from "@/data/services";
import type { EverhourTaskRef } from "@/integrations/everhour/plan";
import { live, runtime } from "./runtime";

/** The Everhour connection (never the key), or `None` when not connected. */
export const everhourConnectionAtom = runtime
  .atom(EverhourSync.use((everhour) => everhour.connection))
  .pipe(live("everhourConnection", ["integration_connections"]));

/** Days to review and tasks without an Everhour task. */
export const everhourAttentionAtom = runtime
  .atom(EverhourSync.use((everhour) => everhour.attention))
  .pipe(live("everhourAttention", ["everhour_bookings", "everhour_task_links", "time_entries", "tasks"]));

/** Everhour's timer, what waits to be sent and the week's totals, for the status area. */
export const everhourStatusAtom = runtime
  .atom(EverhourSync.use((everhour) => everhour.status))
  .pipe(
    live("everhourStatus", [
      "integration_connections",
      "everhour_bookings",
      "everhour_timer_runs",
      "everhour_records",
      "everhour_task_links",
      "time_entries",
      "tasks",
    ]),
  );

/** Where a task's time goes in Everhour, if decided. */
export const everhourLinkAtom = Atom.family((taskId: string) =>
  runtime
    .atom(EverhourSync.use((everhour) => everhour.taskLink(taskId)))
    .pipe(live(`everhourLink:${taskId}`, ["everhour_task_links"])),
);

const concurrent = { concurrent: true } as const;

export const connectEverhourFn = runtime
  .fn((apiKey: string) => EverhourSync.use((everhour) => everhour.connect(apiKey)), concurrent)
  .pipe(Atom.withLabel("connectEverhour"));

export const disconnectEverhourFn = runtime
  .fn(() => EverhourSync.use((everhour) => everhour.disconnect), concurrent)
  .pipe(Atom.withLabel("disconnectEverhour"));

/** Reads Everhour's day totals and time off of older days, for the balance. */
export const readEverhourHistoryFn = runtime
  .fn(
    (range: { readonly from: string; readonly to: string }) =>
      EverhourSync.use((everhour) => everhour.readHistory(range.from, range.to)),
    concurrent,
  )
  .pipe(Atom.withLabel("readEverhourHistory"));

/** The user's "Sync now": everything, time off included. */
export const syncEverhourFn = runtime
  .fn(() => EverhourSync.use((everhour) => everhour.syncAll), concurrent)
  .pipe(Atom.withLabel("syncEverhour"));

export const searchEverhourTasksFn = runtime
  .fn((query: string) => EverhourSync.use((everhour) => everhour.searchTasks(query)), concurrent)
  .pipe(Atom.withLabel("searchEverhourTasks"));

export const chooseEverhourTaskFn = runtime
  .fn(
    (input: { readonly taskId: string; readonly task: EverhourTaskRef | null }) =>
      EverhourSync.use((everhour) => everhour.chooseTask(input.taskId, input.task)),
    concurrent,
  )
  .pipe(Atom.withLabel("chooseEverhourTask"));

export const clearEverhourTaskFn = runtime
  .fn((taskId: string) => EverhourSync.use((everhour) => everhour.clearTask(taskId)), concurrent)
  .pipe(Atom.withLabel("clearEverhourTask"));

export const resolveEverhourDayFn = runtime
  .fn(
    (input: { readonly taskId: string; readonly day: string; readonly how: "accept" | "retry" }) =>
      EverhourSync.use((everhour) => everhour.resolve(input.taskId, input.day, input.how)),
    concurrent,
  )
  .pipe(Atom.withLabel("resolveEverhourDay"));

/** Starts the background sync once; it outlives the components that mount it. */
export const everhourBackgroundAtom = runtime
  .atom(EverhourSync.use((everhour) => everhour.start))
  .pipe(Atom.keepAlive, Atom.withLabel("everhourBackground"));

/**
 * Asks the background sync to run whenever tracked time, a running timer or a
 * task's Everhour choice changes. Not the tables the sync writes about itself,
 * so a sync does not wake the next one.
 */
export const everhourWakeAtom = runtime
  .atom(EverhourSync.use((everhour) => everhour.requestSync))
  .pipe(live("everhourWake", ["tasks", "time_entries", "everhour_task_links"]));
