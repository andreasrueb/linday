import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { LastWorked, RunningTimer } from "@/data/Reads";
import { CONTINUE_OFFER_MS, continueOffer } from "@/lib/continue";
import { elapsedSince, type Tick } from "@/lib/tick";

/** The task offered to continue after a pause, as shown: by its ticket key, or its title without one. */
export interface ContinueOffer {
  readonly taskId: string;
  readonly name: string;
  readonly pausedAtMs: number;
}

type Read<A> = AsyncResult.AsyncResult<A, unknown>;

/**
 * The task to continue after a pause at `nowMs`, or `null`: none was paused in
 * the last hour, a timer runs, or the data is still loading.
 */
export const continueOfferAt = (
  lastWorkedRead: Read<LastWorked | null>,
  runningRead: Read<RunningTimer | null>,
  keys: ReadonlyMap<string, string>,
  nowMs: number | null,
): ContinueOffer | null => {
  const lastWorked = AsyncResult.getOrElse(lastWorkedRead, () => undefined);
  const running = AsyncResult.getOrElse(runningRead, () => undefined);
  if (lastWorked === undefined || running !== null || nowMs === null) return null;
  const offer = continueOffer(lastWorked, false, nowMs);
  return offer === null
    ? null
    : { taskId: offer.taskId, name: keys.get(offer.taskId) ?? offer.title, pausedAtMs: offer.endedAtMs };
};

/**
 * When the running timer or the continue offer shows another text (`GetNow`'s
 * args): the timer's elapsed time, or the offer's minutes until it ends, after
 * which nothing ticks until work is paused again. `undefined` while neither
 * can show or the data is loading.
 */
export const timerOrOfferTick = (
  lastWorkedRead: Read<LastWorked | null>,
  runningRead: Read<RunningTimer | null>,
): Tick | undefined => {
  const lastWorked = AsyncResult.getOrElse(lastWorkedRead, () => undefined);
  const running = AsyncResult.getOrElse(runningRead, () => undefined);
  if (running === undefined) return undefined;
  if (running !== null) return elapsedSince(running.runningSinceMs);
  if (lastWorked === undefined || lastWorked === null) return undefined;
  const pausedAtMs = lastWorked.endedAtMs;
  return { since: pausedAtMs, from: pausedAtMs + 60_000, until: pausedAtMs + CONTINUE_OFFER_MS };
};
