import type { TaskStatus } from "@linday/shared";
import type { BoardItem } from "@/data/Reads";

/** The board day tests use, 2 November 2026, as today. */
export const DAY = "2026-11-02";
/** The day after `DAY`. */
export const TOMORROW = "2026-11-03";
/** 09:00 UTC on `DAY`. */
export const NINE = Date.UTC(2026, 10, 2, 9);

/** A planned task on `day`'s board (`DAY` unless given), as `Reads.board` returns it. */
export const boardItem = (
  id: string,
  position: number,
  options: { readonly status?: TaskStatus; readonly runningSinceMs?: number; readonly day?: string } = {},
): BoardItem => {
  const status = options.status ?? "ready";
  const day = options.day ?? DAY;
  return {
    task: {
      id,
      title: `Task ${id}`,
      description: null,
      estimateMinutes: null,
      position,
      status,
      runningSinceMs: options.runningSinceMs ?? null,
      doneDay: status === "done" ? day : null,
      createdAtMs: NINE - 86_400_000,
      trackedTotalMs: 0,
      labels: [],
      presence: "listed",
    },
    day,
    kind: "planned",
    position,
    plannedMinutes: null,
    trackedOnDayMs: 0,
    statusAsOfDay: status,
    entries: [],
  };
};

/** Todo: a, b. In progress: r, running since 09:00. Done: d. */
export const board: ReadonlyArray<BoardItem> = [
  boardItem("a", 1),
  boardItem("b", 2),
  boardItem("r", 3, { status: "started", runningSinceMs: NINE }),
  boardItem("d", 4, { status: "done" }),
];

/** Tomorrow's board: a and b in Todo. */
export const tomorrowsBoard: ReadonlyArray<BoardItem> = [
  boardItem("a", 1, { day: TOMORROW }),
  boardItem("b", 2, { day: TOMORROW }),
];
