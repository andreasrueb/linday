import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import {
  type PlotEntry,
  computeAverageCurve,
  computeCumulativeCurve,
  computeEarnedValueCurve,
  normalizeOverlappingEntries,
  pacePoints,
  pauseSpans,
} from "./cycleChartMath";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");

/** A local time in Zurich, e.g. "2026-01-01T22:30". */
function local(time: string): DateTime.Zoned {
  return DateTime.makeZonedUnsafe(time, { timeZone: zone, adjustForTimeZone: true });
}


function makeEntry(
  taskId: string,
  start: string,
  end: string,
  done = false,
  estimateMinutes: number | null = null,
): PlotEntry {
  return {
    taskId,
    done,
    estimateMinutes,
    startedAtMs: DateTime.toEpochMillis(local(start)),
    endedAtMs: DateTime.toEpochMillis(local(end)),
  };
}

function expectNear(actual: number, expected: number, digits: number = 4): void {
  expect(actual).toBeCloseTo(expected, digits);
}

describe("cycle chart overlap normalization", () => {
  test("pushes overlapping entries forward sequentially", () => {
    const entries: PlotEntry[] = [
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
    const entries: PlotEntry[] = [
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
    const entries: PlotEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30", true, 60),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00", false, 40),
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
    const entries: PlotEntry[] = [
      makeEntry("task-1", "2026-01-02T00:30", "2026-01-02T01:30"),
      makeEntry("task-2", "2026-01-02T09:00", "2026-01-02T10:00"),
    ];

    const average = computeAverageCurve(entries, zone);

    // One day with 120 minutes; two half-days would average to 60.
    expectNear(average.at(-1)!.y, 120);
  });
});

describe("pacePoints", () => {
  test("rises an hour per hour from the usual start and stays flat during the usual break", () => {
    // 8h24 from 08:00 with 45 minutes at 12:00: four hours before the break, done at 17:09.
    const plan = { startMinutes: 480, endMinutes: 1029, targetMinutes: 504, pause: { startMinutes: 720, endMinutes: 765 } };
    expect(pacePoints(plan)).toEqual([
      { x: 8, y: 0 },
      { x: 12, y: 240 },
      { x: 12.75, y: 240 },
      { x: 17.15, y: 504 },
    ]);
  });

  test("is one straight line when the break has no time", () => {
    expect(pacePoints({ startMinutes: 540, endMinutes: 1044, targetMinutes: 504, pause: null })).toEqual([
      { x: 9, y: 0 },
      { x: 17.4, y: 504 },
    ]);
  });
});

describe("pauseSpans", () => {
  test("are the gaps between tracked work; a change of task and the time after the last work are none", () => {
    const entries = [
      makeEntry("a", "2026-01-05T08:00", "2026-01-05T10:00"),
      // Started the instant a stopped: no pause.
      makeEntry("b", "2026-01-05T10:00", "2026-01-05T12:00"),
      makeEntry("a", "2026-01-05T12:45", "2026-01-05T15:00"),
      // Stopped and started within the same minute: too short to show.
      makeEntry("a", "2026-01-05T15:00:30", "2026-01-05T16:00"),
    ];
    expect(pauseSpans(entries, true, local("2026-01-05T17:00"))).toEqual([{ from: 12, to: 12.75 }]);
  });

  test("a day with one stretch of work, or none, has no pause", () => {
    const now = local("2026-01-05T17:00");
    expect([pauseSpans([makeEntry("a", "2026-01-05T08:00", "2026-01-05T10:00")], true, now), pauseSpans([], true, now)]).toEqual([
      [],
      [],
    ]);
  });
});
