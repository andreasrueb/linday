import * as Schema from "effect/Schema";

/** The running timer as the app window reports it to the menu bar. */
export const RunningTimer = Schema.Struct({
  taskId: Schema.String,
  title: Schema.String,
  runningSinceMs: Schema.Int,
  /** The key of the ticket the task mirrors (`ENG-58`), shown instead of the title. */
  ticketKey: Schema.NullOr(Schema.String),
});
export type RunningTimer = typeof RunningTimer.Type;

/** A report from the window: the running timer, or `null` when none runs. */
export const RunningReport = Schema.NullOr(RunningTimer);

/** The task the app window offers to continue after a pause. */
export const ContinueOffer = Schema.Struct({
  taskId: Schema.String,
  /** Its ticket key, or its title without one. */
  name: Schema.String,
});
export type ContinueOffer = typeof ContinueOffer.Type;

/** A report from the window: the task to continue, or `null` when there is none. */
export const ContinueReport = Schema.NullOr(ContinueOffer);

/** Menu bar space is short; longer labels are cut with an ellipsis. */
const MAX_TITLE_LENGTH = 24;

/** Elapsed time as "h:mm:ss"; a start in the future (clock moved back) counts as 0. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

/** A task title or ticket key, cut to fit the menu bar. */
export function shortTitle(title: string): string {
  const chars = Array.from(title.trim());
  return chars.length <= MAX_TITLE_LENGTH ? chars.join("") : `${chars.slice(0, MAX_TITLE_LENGTH - 1).join("")}…`;
}

/**
 * The text next to the menu bar icon: the elapsed time and the ticket key, or
 * the title for a task without a ticket. Empty while no timer runs.
 */
export function trayTitle(running: RunningTimer | null, nowMs: number): string {
  if (running === null) return "";
  return ` ${formatElapsed(nowMs - running.runningSinceMs)}  ${shortTitle(running.ticketKey ?? running.title)}`;
}
