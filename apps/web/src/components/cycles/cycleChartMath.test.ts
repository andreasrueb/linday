import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import type { CycleTimeEntry } from "@/lib/types";
import {
  computeAverageCurve,
  computeCumulativeCurve,
  computeEarnedValueCurve,
  normalizeOverlappingEntries,
} from "./cycleChartMath";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");

/** A local time in Zurich, e.g. "2026-01-01T22:30". */
function local(time: string): DateTime.Zoned {
  return DateTime.makeZonedUnsafe(time, { timeZone: zone, adjustForTimeZone: true });
}

let nextId = 0;

function makeEntry(
  cycleItemId: string,
  start: string,
  end: string,
  status: CycleTimeEntry["cycleItemStatus"] = "todo",
  estimateMinutes: number | null = null,
): CycleTimeEntry {
  return {
    id: `entry-${nextId++}`,
    cycleItemId,
    taskTitle: cycleItemId,
    cycleItemStatus: status,
    estimateMinutes,
    startedAt: DateTime.formatIso(local(start)),
    endedAt: DateTime.formatIso(local(end)),
    durationSeconds: null,
  };
}

function expectNear(actual: number, expected: number, digits: number = 4): void {
  expect(actual).toBeCloseTo(expected, digits);
}

describe("cycle chart overlap normalization", () => {
  test("pushes overlapping entries forward sequentially", () => {
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30"),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00"),
    ];

    const normalized = normalizeOverlappingEntries(entries, false, local("2026-01-01T23:00"));

    expect(normalized).toHaveLength(2);
    expectNear(normalized[0]!.startHour, 22);
    expectNear(normalized[0]!.endHour, 22.5);
    expectNear(normalized[1]!.startHour, 22.5);
    expectNear(normalized[1]!.endHour, 23 + 10 / 60);
  });

  test("keeps cumulative curve monotonic in x with overlaps", () => {
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30"),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00"),
    ];

    const curve = computeCumulativeCurve(entries, false, local("2026-01-01T23:00"));

    expect(curve).toHaveLength(4);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.x).toBeGreaterThanOrEqual(curve[i - 1]!.x);
    }

    expectNear(curve.at(-1)!.y, 70);
  });

  test("keeps earned curve monotonic and applies completion jump", () => {
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30", "done", 60),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00", "in_progress", 40),
    ];

    const curve = computeEarnedValueCurve(entries, false, local("2026-01-01T23:30"));

    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.x).toBeGreaterThanOrEqual(curve[i - 1]!.x);
    }

    const jumpPoint = curve.find((p) => Math.abs(p.x - 22.5) < 0.0001 && p.y > 30);
    expect(jumpPoint).toBeDefined();
    expectNear(curve.at(-1)!.y, 100);
  });
});

describe("average curve", () => {
  test("groups entries by local day, so work just after midnight counts as one day", () => {
    // 00:30 in Zurich is 23:30 UTC on the previous day.
    const entries: CycleTimeEntry[] = [
      makeEntry("task-1", "2026-01-02T00:30", "2026-01-02T01:30"),
      makeEntry("task-2", "2026-01-02T09:00", "2026-01-02T10:00"),
    ];

    const average = computeAverageCurve(entries, zone);

    // One day with 120 minutes; two half-days would average to 60.
    expectNear(average.at(-1)!.y, 120);
  });
});
