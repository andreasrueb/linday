import type { RenderProcessGoneDetails } from "electron";

/**
 * A window page that crashes this often within this time is not loaded again
 * on its own: one that crashes on every start would loop forever.
 */
export const RELOAD_LIMIT = { crashes: 3, withinMs: 60_000 } as const;

/** What to do after the window's renderer is gone, and the crashes to remember for the next time. */
export interface CrashDecision {
  /** The times of the recent crashes, this one included. */
  readonly crashes: ReadonlyArray<number>;
  /** Whether to load the page again. */
  readonly reload: boolean;
}

/**
 * Decides after the window's renderer is gone at `nowMs`, given the times of
 * earlier crashes. `null` for a clean exit, which is no crash (the app quits,
 * the window closes). Crashes older than the limit's time are forgotten.
 */
export function afterRendererGone(
  crashes: ReadonlyArray<number>,
  reason: RenderProcessGoneDetails["reason"],
  nowMs: number,
): CrashDecision | null {
  if (reason === "clean-exit") return null;
  const recent = [...crashes.filter((atMs) => nowMs - atMs < RELOAD_LIMIT.withinMs), nowMs];
  return { crashes: recent, reload: recent.length <= RELOAD_LIMIT.crashes };
}
