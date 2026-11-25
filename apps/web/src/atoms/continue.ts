import { useEffect, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { continueOffer } from "@/lib/continue";
import { useCoarseNow } from "./clock";
import { lastWorkedAtom, runningTimerAtom } from "./data";
import { linearKeysAtom } from "./linear";

const NO_KEYS: ReadonlyMap<string, string> = new Map();

/** The task offered to continue after a pause, as shown: by its ticket key, or its title without one. */
export interface ContinueOffer {
  readonly taskId: string;
  readonly name: string;
  readonly pausedAtMs: number;
  readonly nowMs: number;
}

/**
 * The task to continue after a pause, or `null`: none was paused in the last
 * hour, a timer runs, or the data is still loading.
 */
export function useContinueOffer(): ContinueOffer | null {
  const lastWorked = useAtomValue(lastWorkedAtom);
  const running = useAtomValue(runningTimerAtom);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const candidate =
    AsyncResult.isSuccess(lastWorked) && AsyncResult.isSuccess(running) && running.value === null
      ? lastWorked.value
      : null;
  // The offer ends by the clock, so the clock is read while there is one to end, and no longer:
  // once the hour is over nothing ticks until work is paused again.
  const pausedAtMs = candidate?.endedAtMs ?? null;
  const [expiredPauseMs, setExpiredPauseMs] = useState<number | null>(null);
  const open = pausedAtMs !== null && pausedAtMs !== expiredPauseMs;
  const nowMs = useCoarseNow(open);
  const offer = open ? continueOffer(candidate, false, nowMs) : null;
  const expired = open && offer === null;
  useEffect(() => {
    if (expired) setExpiredPauseMs(pausedAtMs);
  }, [expired, pausedAtMs]);
  if (offer === null) return null;
  return { taskId: offer.taskId, name: keys.get(offer.taskId) ?? offer.title, pausedAtMs: offer.endedAtMs, nowMs };
}
