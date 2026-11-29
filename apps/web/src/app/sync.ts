import * as Subscription from "@effect/ui/Subscription";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Reactivity from "effect/reactivity/Reactivity";
import { EverhourSync, LinearSync } from "@/data/services";

/*
 * The integrations' background work, as root Subscriptions: they run while the
 * app is open (the data is), and draw nothing.
 */

/**
 * Syncs with Linear now and every five minutes. Does nothing while not
 * connected. The root also syncs when the window regains focus (`SyncLinear`).
 */
export const linearAutoSync = Subscription.make(
  "linearAutoSync",
  Stream.fromEffect(LinearSync.use((linear) => linear.sync.pipe(Effect.repeat(Schedule.spaced("5 minutes"))))).pipe(
    Stream.drain,
  ),
);

/** Starts Everhour's background sync (once; it runs every minute and on request). Desktop only. */
export const everhourBackground = Subscription.make(
  "everhourBackground",
  Stream.fromEffect(EverhourSync.use((everhour) => everhour.start)).pipe(Stream.drain),
);

/**
 * Asks Everhour's background sync to run whenever tracked time, a running
 * timer or a task's Everhour choice changes. Not the tables the sync writes
 * about itself, so a sync does not wake the next one. Desktop only.
 */
export const everhourWake = Subscription.make(
  "everhourWake",
  Stream.unwrap(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      const reactivity = yield* Reactivity.Reactivity;
      return reactivity.stream(["tasks", "time_entries", "everhour_task_links"], everhour.requestSync);
    }),
  ).pipe(Stream.drain),
);
