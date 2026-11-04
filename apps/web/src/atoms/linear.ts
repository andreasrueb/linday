import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Atom from "effect/reactivity/Atom";
import { LinearSync } from "@/data/services";
import { live, runtime } from "./runtime";

/** The Linear connection (never the key), or `None` when not connected. */
export const linearConnectionAtom = runtime
  .atom(LinearSync.use((linear) => linear.connection))
  .pipe(live("linearConnection", ["integration_connections"]));

/** The teams the stored key can see; asks Linear again when the connection changes. */
export const linearTeamsAtom = runtime
  .atom(LinearSync.use((linear) => linear.teams))
  .pipe(live("linearTeams", ["integration_connections"]));

/** The Linear issue a task mirrors, if any. */
export const linearLinkAtom = Atom.family((taskId: string) =>
  runtime
    .atom(LinearSync.use((linear) => linear.link(taskId)))
    .pipe(live(`linearLink:${taskId}`, ["integration_task_links"])),
);

/** Issue keys of linked tasks, by task id, for lists. */
export const linearKeysAtom = runtime
  .atom(LinearSync.use((linear) => linear.linkedKeys))
  .pipe(live("linearKeys", ["integration_task_links"]));

const concurrent = { concurrent: true } as const;

export const connectLinearFn = runtime
  .fn((apiKey: string) => LinearSync.use((linear) => linear.connect(apiKey)), concurrent)
  .pipe(Atom.withLabel("connectLinear"));

export const setLinearTeamsFn = runtime
  .fn((teamIds: ReadonlyArray<string>) => LinearSync.use((linear) => linear.setUnassignedTeams(teamIds)), concurrent)
  .pipe(Atom.withLabel("setLinearTeams"));

export const syncLinearFn = runtime
  .fn(() => LinearSync.use((linear) => linear.sync), concurrent)
  .pipe(Atom.withLabel("syncLinear"));

export const disconnectLinearFn = runtime
  .fn(() => LinearSync.use((linear) => linear.disconnect), concurrent)
  .pipe(Atom.withLabel("disconnectLinear"));

/**
 * Syncs with Linear when mounted and every five minutes, and again whenever
 * the window regains focus. Does nothing while not connected.
 */
export const linearAutoSyncAtom = runtime
  .atom(LinearSync.use((linear) => linear.sync.pipe(Effect.repeat(Schedule.spaced("5 minutes")))))
  .pipe(Atom.refreshOnWindowFocus, Atom.withLabel("linearAutoSync"));
