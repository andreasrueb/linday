import { describe, expect, test } from "bun:test";
import type { CycleTimeEntry } from "@/lib/types";
import {
  computeCumulativeCurve,
  computeEarnedValueCurve,
  normalizeOverlappingEntries,
} from "./cycleChartMath";

function localIso(hour: number, minute: number): string {
  return new Date(2026, 0, 1, hour, minute, 0, 0).toISOString();
}

function makeEntry(
  cycleItemId: string,
  startHour: number,
  startMinute: number,
  endHour: number,
  endMinute: number,
  status: CycleTimeEntry["cycleItemStatus"] = "todo",
  estimateMinutes: number | null = null,
): CycleTimeEntry {
  return {
    id: crypto.randomUUID(),
    cycleItemId,
    taskTitle: cycleItemId,
    cycleItemStatus: status,
    estimateMinutes,
    startedAt: localIso(startHour, startMinute),
    endedAt: localIso(endHour, endMinute),
    durationSeconds: null,
  };
}

function expectNear(actual: number, expected: number, digits: number = 4): void {
  expect(actual).toBeCloseTo(expected, digits);
}

describe("cycle chart overlap normalization", () => {
  test("pushes overlapping entries forward sequentially", () => {
    const now = new Date(2026, 0, 1, 23, 0, 0, 0);
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", 22, 0, 22, 30),
      makeEntry("task-2", 22, 20, 23, 0),
    ];

    const normalized = normalizeOverlappingEntries(entries, false, now);

    expect(normalized).toHaveLength(2);
    expectNear(normalized[0]!.startHour, 22);
    expectNear(normalized[0]!.endHour, 22.5);
    expectNear(normalized[1]!.startHour, 22.5);
    expectNear(normalized[1]!.endHour, 23 + 10 / 60);
  });

  test("keeps cumulative curve monotonic in x with overlaps", () => {
    const now = new Date(2026, 0, 1, 23, 0, 0, 0);
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", 22, 0, 22, 30),
      makeEntry("task-2", 22, 20, 23, 0),
    ];

    const curve = computeCumulativeCurve(entries, false, now);

    expect(curve).toHaveLength(4);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.x).toBeGreaterThanOrEqual(curve[i - 1]!.x);
    }

    expectNear(curve.at(-1)!.y, 70);
  });

  test("keeps earned curve monotonic and applies completion jump", () => {
    const now = new Date(2026, 0, 1, 23, 30, 0, 0);
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", 22, 0, 22, 30, "done", 60),
      makeEntry("task-2", 22, 20, 23, 0, "in_progress", 40),
    ];

    const curve = computeEarnedValueCurve(entries, false, now);

    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.x).toBeGreaterThanOrEqual(curve[i - 1]!.x);
    }

    const jumpPoint = curve.find((p) => Math.abs(p.x - 22.5) < 0.0001 && p.y > 30);
    expect(jumpPoint).toBeDefined();
    expectNear(curve.at(-1)!.y, 100);
  });
});
