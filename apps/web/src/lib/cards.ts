import { boardColumn, type BoardColumn, runningMsOn, statusOnDay } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import type { BadgeStatus } from "@/components/todo/StatusBadge";
import type { PlanItem } from "@/data/Reads";

const localZone = DateTime.zoneMakeLocal();

/** A card as the board for `day` shows it. */
export interface Card<I extends PlanItem = PlanItem> {
  readonly item: I;
  readonly column: BoardColumn;
  readonly badge: BadgeStatus;
  readonly trackedMs: number;
  /** The day's budget, else what is left of the task's estimate. */
  readonly minutes: number | null;
}

export const toCard = <I extends PlanItem>(item: I, day: string, today: string, now: number): Card<I> => {
  const status = statusOnDay(
    { status: item.task.status, statusAsOfDay: item.statusAsOfDay, trackedOnDayMs: item.trackedOnDayMs },
    day,
    today,
  );
  const running = item.task.runningSinceMs !== null;
  const column = boardColumn(status, running, day, today);
  const runningOnDay = runningMsOn(item.task.runningSinceMs, day, now, localZone);
  const runningTotal = item.task.runningSinceMs === null ? 0 : Math.max(0, now - item.task.runningSinceMs);
  const estimate = item.task.estimateMinutes;
  return {
    item,
    column,
    badge: column === "inProgress" ? "in_progress" : column === "done" ? "done" : status === "started" ? "paused" : "todo",
    trackedMs: item.trackedOnDayMs + runningOnDay,
    minutes:
      item.plannedMinutes ??
      (estimate === null ? null : Math.max(0, Math.ceil(estimate - (item.task.trackedTotalMs + runningTotal) / 60_000))),
  };
};

