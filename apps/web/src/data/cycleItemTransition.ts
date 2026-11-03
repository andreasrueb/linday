import type { CycleItemStatus } from "@linday/shared";

/** What `planCycleItemMove` needs to know about the database. */
export interface MoveContext {
  item: { id: string; status: CycleItemStatus };
  /** Every other item that is in progress (normally none or one). */
  otherInProgressIds: ReadonlyArray<string>;
  /** Unfinished items of the same task on earlier days. */
  pastIncomplete: ReadonlyArray<{ readonly id: string; readonly status: CycleItemStatus }>;
  /** Unfinished items of the same task on later days with no tracked time. */
  untrackedFutureIds: ReadonlyArray<string>;
  /** Seconds tracked on this item, counting a running timer up to now. */
  trackedSeconds: number;
}

export type MoveEffect =
  /** Close the item's running time entries. */
  | { type: "stopTimer"; itemId: string }
  /** Open a running time entry for the item. */
  | { type: "startTimer"; itemId: string }
  /** Change another item's status and record the transition. */
  | { type: "setStatus"; itemId: string; from: CycleItemStatus; to: CycleItemStatus }
  /** Delete an item (its time entries go with it). */
  | { type: "delete"; itemId: string }
  /**
   * Write the moved item's status, position and day. The transition is
   * recorded only when `from` and `to` differ.
   */
  | { type: "update"; itemId: string; from: CycleItemStatus; to: CycleItemStatus };

/**
 * Work out everything that has to change when a cycle item moves to `to`.
 *
 * Rules:
 *  - Only one item is in progress at a time: starting one pauses the others.
 *  - A timer runs exactly while an item is in progress.
 *  - Finishing an item finishes the same task's unfinished items on earlier
 *    days. If the item is such a carried-over copy with no tracked time, it
 *    is deleted so the task counts as done on the day it was planned.
 *    Otherwise, carried-over copies on later days without tracked time are
 *    deleted.
 */
export function planCycleItemMove(ctx: MoveContext, to: CycleItemStatus): MoveEffect[] {
  const { item } = ctx;
  const effects: MoveEffect[] = [];

  if (to === "in_progress") {
    for (const otherId of ctx.otherInProgressIds) {
      effects.push(
        { type: "stopTimer", itemId: otherId },
        { type: "setStatus", itemId: otherId, from: "in_progress", to: "todo" },
      );
    }
    if (item.status !== "in_progress") {
      effects.push({ type: "startTimer", itemId: item.id });
    }
  } else if (item.status === "in_progress") {
    effects.push({ type: "stopTimer", itemId: item.id });
  }

  if (to === "done") {
    for (const past of ctx.pastIncomplete) {
      effects.push(
        { type: "stopTimer", itemId: past.id },
        { type: "setStatus", itemId: past.id, from: past.status, to: "done" },
      );
    }

    if (ctx.pastIncomplete.length > 0 && ctx.trackedSeconds === 0) {
      effects.push({ type: "delete", itemId: item.id });
      return effects;
    }

    for (const futureId of ctx.untrackedFutureIds) {
      effects.push({ type: "delete", itemId: futureId });
    }
  }

  effects.push({ type: "update", itemId: item.id, from: item.status, to });
  return effects;
}
