import { boardColumn, type BoardColumn, runningMs, runningMsOn, statusOnDay } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import type { BadgeStatus } from "./badge";
import { bookedBy } from "./integrationNames";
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
  // Booked time is done for its day: it is not work to pick up.
  const column = item.task.presence === "booked" && !running ? "done" : boardColumn(status, running, day, today);
  const runningOnDay = runningMsOn(item.task.runningSinceMs, day, now, localZone);
  const runningTotal = runningMs(item.task.runningSinceMs, now, localZone);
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

/** The note on a card: time booked outside the list, or a task carried over from an earlier day. */
export const cardBadge = (card: Card): string | undefined =>
  card.item.task.presence === "booked"
    ? bookedBy === null
      ? "Booked"
      : `Booked in ${bookedBy}`
    : card.item.kind === "carried"
      ? "Carried over"
      : undefined;
