import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import type { PlanItem } from "@/data/Reads";
import { cardBadge, toCard } from "./cards";

const DAY = "2026-11-26";

const item = (presence: "listed" | "booked", runningSinceMs: number | null = null): PlanItem => ({
  task: {
    id: "t",
    title: "Planning [WEB-2]",
    description: null,
    estimateMinutes: null,
    position: 1000,
    status: "started",
    runningSinceMs,
    doneDay: null,
    createdAtMs: 0,
    trackedTotalMs: 3_600_000,
    labels: [],
    presence,
  },
  day: DAY,
  kind: "worked",
  position: 1000,
  plannedMinutes: null,
  trackedOnDayMs: 3_600_000,
  statusAsOfDay: "started",
});

test("booked time shows as done with its note unless its timer runs; a listed task worked on stays in progress", () => {
  const now = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-26T14:00:00Z"));
  const card = (i: PlanItem) => {
    const c = toCard(i, DAY, DAY, now);
    return [c.column, cardBadge(c)];
  };
  expect([card(item("booked")), card(item("booked", now - 60_000)), card(item("listed"))]).toEqual([
    ["done", "Booked in Everhour"],
    ["inProgress", "Booked in Everhour"],
    ["todo", undefined],
  ]);
});
