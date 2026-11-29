/**
 * When a screen needs the time again: whenever an elapsed time counted from
 * `since` changes as `formatMs` shows it (each second in its first minute,
 * then each whole minute), not before `from`, and never after `until`.
 * `{ since: 0 }` is every whole minute of the clock.
 */
export interface Tick {
  readonly since: number;
  readonly from?: number | undefined;
  readonly until?: number | undefined;
}

/** Every whole minute: for what is shown in minutes, by the day, or only read. */
export const EVERY_MINUTE: Tick = { since: 0 };

/** An elapsed time counted from `since`, shown to the second in its first minute. */
export const elapsedSince = (since: number): Tick => ({ since });

/** When `formatMs(nowMs - since)` next changes, after `nowMs`. */
const nextChange = (nowMs: number, since: number): number => {
  const elapsedMs = nowMs - since;
  if (elapsedMs < 0) return since;
  const step = elapsedMs < 60_000 ? 1_000 : 60_000;
  return since + (Math.floor(elapsedMs / step) + 1) * step;
};

/** When the time is next needed after `nowMs`, or `null` when no more. */
export const nextTick = (nowMs: number, { since, from, until }: Tick): number | null => {
  if (until !== undefined && nowMs >= until) return null;
  const next = from !== undefined && nowMs < from ? from : nextChange(nowMs, since);
  return until === undefined ? next : Math.min(next, until);
};
