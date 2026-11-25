import * as Clock from "effect/Clock";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";

// These atoms read the Effect `Clock` synchronously, so they never start out empty.

/** The current time in epoch milliseconds, updated every second while in use. */
const tickingNowAtom = Atom.make(
  Stream.fromEffectSchedule(Clock.currentTimeMillis, Schedule.spaced("1 second")),
).pipe(Atom.withLabel("tickingNow"));

/** The current time, updated every 20 seconds while in use: enough for what is shown in minutes. */
const coarseNowAtom = Atom.make(
  Stream.fromEffectSchedule(Clock.currentTimeMillis, Schedule.spaced("20 seconds")),
).pipe(Atom.withLabel("coarseNow"));

/** The time this atom was first read while unused. */
const stillNowAtom = Atom.make(Clock.currentTimeMillis).pipe(Atom.withLabel("stillNow"));

/**
 * The current time, re-rendering every second while `ticking` (e.g. while a
 * timer runs); otherwise the time of the first read.
 */
export function useNow(ticking: boolean): number {
  const atom: Atom.Atom<AsyncResult.AsyncResult<number, unknown>> = ticking ? tickingNowAtom : stillNowAtom;
  return AsyncResult.getOrThrow(useAtomValue(atom));
}

/**
 * The current time for what is shown in minutes, re-rendering every 20
 * seconds while `ticking`; otherwise the time of the first read.
 */
export function useCoarseNow(ticking: boolean): number {
  const atom: Atom.Atom<AsyncResult.AsyncResult<number, unknown>> = ticking ? coarseNowAtom : stillNowAtom;
  return AsyncResult.getOrThrow(useAtomValue(atom));
}
