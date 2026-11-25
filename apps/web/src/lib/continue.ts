import type { LastWorked } from "@/data/Reads";

/** How long after work stopped its task is offered to continue. */
export const CONTINUE_OFFER_MS = 3_600_000;

/**
 * The task to offer after a pause: the one worked on last, for an hour after
 * that work ended and while no timer runs. Nothing is stored for it; a break is
 * only the time the timer was stopped.
 */
export const continueOffer = (lastWorked: LastWorked | null, running: boolean, nowMs: number): LastWorked | null => {
  if (lastWorked === null || running) return null;
  const pausedForMs = nowMs - lastWorked.endedAtMs;
  return pausedForMs < CONTINUE_OFFER_MS ? lastWorked : null;
};
