import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import { linearTicks } from "./chartScale";
import {
  chartBounds,
  placeStepLabels,
  showsRibbonLabel,
  stepText,
  describePlan,
  hourTicks,
  offHours,
  readoutPlacement,
  runningEntry,
  toPlotEntries,
} from "./cycleChartLayout";

// Values d3-array 3.2.1's `ticks` returns for the same input.
test("ticks are the round values d3 picks: every two hours over a long day, and fractions over a small range", () => {
  expect(hourTicks(6, 23)).toEqual([6, 8, 10, 12, 14, 16, 18, 20, 22]);
  expect(hourTicks(0, 23)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
  expect(linearTicks(7.5, 23, 12)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  expect(linearTicks(-3.2, 4.7, 5)).toEqual([-2, 0, 2, 4]);
  expect(linearTicks(0, 0.03, 4)).toEqual([0, 0.01, 0.02, 0.03]);
  expect(linearTicks(10, 0, 5)).toEqual([10, 8, 6, 4, 2, 0]);
});

test("the chart spans the working day and an hour either side, widened to the time tracked and now, never past midnight", () => {
  const none = { tracked: [], estimated: [], avgCurve: [], isToday: false, nowHour: 0 };
  // 08:30 to 17:09 with an hour's margin, in whole hours. Bug caught: the old 6am to 11pm.
  const plan = { targetMinutes: 480, startMinutes: 510, endMinutes: 1029, pause: null };
  expect(chartBounds({ ...none, plan })).toEqual({ minHour: 7, maxHour: 19, maxMinutes: 600 });
  // No hours: 9 to 5 and the margin.
  expect(chartBounds({ ...none, plan: null })).toEqual({ minHour: 8, maxHour: 18, maxMinutes: 600 });
  // Work from 06:10 to 21:20 on a past day, its readout right of it. Bug caught: tracked time cut off at the window's edge.
  expect(
    chartBounds({
      ...none,
      tracked: [
        { x: 6 + 1 / 6, y: 0 },
        { x: 21 + 1 / 3, y: 720 },
      ],
      plan,
    }),
  ).toEqual({ minHour: 6, maxHour: 23, maxMinutes: 720 });
  // Today at 16:55 on that plan: room for the readout up to 7pm. Bug caught: it pushed over the lines at 6pm.
  expect(chartBounds({ ...none, tracked: [{ x: 9, y: 0 }], isToday: true, nowHour: 16 + 55 / 60, plan }).maxHour).toBe(19);
  // Today at 23:30, a week's average above the day's hours; a day ending at 23:30 stops at midnight.
  expect(
    chartBounds({
      ...none,
      avgCurve: [{ x: 12, y: 725 }],
      isToday: true,
      nowHour: 23.5,
      plan: { targetMinutes: 480, startMinutes: 900, endMinutes: 1410, pause: null },
    }),
  ).toEqual({ minHour: 14, maxHour: 24, maxMinutes: 780 });
});

test("the readout sits right of the lines' ends, level with them, and pushed apart or to the left where room is short", () => {
  const ends = { endX: 300, innerWidth: 600, innerHeight: 160, width: 120 };
  // Far apart: each name level with its end (4 below, on its baseline), the difference between.
  expect(readoutPlacement({ ...ends, trackedY: 40, estimatedY: 100 })).toEqual({
    x: 308,
    anchor: "start",
    trackedY: 44,
    differenceY: 74,
    estimatedY: 104,
  });
  // Ends 4 pixels apart, tracked below: the names pushed apart around them so the three lines do not overlap.
  // Bug caught: the names drawn on top of each other.
  expect(readoutPlacement({ ...ends, trackedY: 82, estimatedY: 78 })).toEqual({
    x: 308,
    anchor: "start",
    // Centred on the ends' middle, 80: lines at 66, 80 and 94, baselines 4 below.
    trackedY: 98,
    differenceY: 84,
    estimatedY: 70,
  });
  // Near the right edge: to the left of the ends. Bug caught: text cut off by the card.
  const near = readoutPlacement({ ...ends, endX: 520, trackedY: 40, estimatedY: 100 });
  expect([near.x, near.anchor]).toEqual([512, "end"]);
});

test("the chart is named by the day's hours and its break, the end past midnight on the clock", () => {
  expect(
    describePlan({ targetMinutes: 504, startMinutes: 480, endMinutes: 1029, pause: { startMinutes: 720, endMinutes: 765 } }),
  ).toBe("Tracked time against 8h 24m, 08:00 to 17:09, break 12:00 to 12:45");
  expect(describePlan({ targetMinutes: 480, startMinutes: 1200, endMinutes: 1500, pause: null })).toBe(
    "Tracked time against 8h, 20:00 to 01:00",
  );
  expect(describePlan(null)).toBe("Tracked time on a day without hours");
});

test("a running timer is open on the day it started, but not on the next: it stopped at midnight; the off hours cover a day without hours", () => {
  const zone = DateTime.zoneMakeOffset(0);
  const midnight = Date.UTC(2026, 10, 2);
  const running = {
    taskId: "t",
    title: "T",
    runningSinceMs: midnight - 3_600_000,
    estimateMinutes: 90,
    trackedBeforeMs: 600_000,
  };
  // 20 minutes on the day without a time of day used the estimate too.
  const unplaced = {
    id: "d",
    taskId: "t",
    day: "2026-11-01",
    startedAtMs: null,
    endedAtMs: null,
    durationMs: 1_200_000,
    source: "manual" as const,
    title: "T",
    estimateMinutes: 90,
    doneDay: null,
    trackedBeforeMs: 600_000,
  };
  expect(runningEntry(running, "2026-11-01", zone, [unplaced])).toEqual([
    {
      taskId: "t",
      title: "T",
      done: false,
      estimateMinutes: 90,
      estimateUsedMinutes: 30,
      startedAtMs: midnight - 3_600_000,
      endedAtMs: null,
    },
  ]);
  expect(runningEntry(running, "2026-11-02", zone, [])).toEqual([]);
  // The same for its entries on the clock. Bug caught: time without a time of day not counted against the estimate.
  const placed = {
    ...unplaced,
    id: "p",
    startedAtMs: midnight - 7_200_000,
    endedAtMs: midnight - 3_600_000,
    durationMs: 3_600_000,
  };
  expect(toPlotEntries([unplaced, placed]).map((e) => e.estimateUsedMinutes)).toEqual([30]);
  const x = (hour: number) => (hour - 6) * 10;
  expect(offHours(null, x, 170)).toEqual({ leftTo: 170, rightFrom: 170 });
  expect(offHours({ targetMinutes: 480, startMinutes: 300, endMinutes: 1440, pause: null }, x, 170)).toEqual({
    leftTo: 0,
    rightFrom: 170,
  });
});

test("a ribbon block names its task when enough of the name fits, and shows no stub of one", () => {
  // 120 pixels: the start of a long title with an ellipsis. 50: "U..." would name nothing.
  // Bug caught: a stub of two letters, or a title hidden that would mostly fit.
  expect([
    showsRibbonLabel("Fix the flaky upload test", 120),
    showsRibbonLabel("Update dependencies", 50),
    showsRibbonLabel("Break", 40),
    showsRibbonLabel("Break", 31),
  ]).toEqual([true, false, true, false]);
});

test("a step says how much its task finished under its estimate, in full against what was left of it", () => {
  const step = {
    taskId: "a",
    title: "Rebuild the invoice export",
    x: 11.5,
    from: 150,
    to: 239.9,
    estimateMinutes: 240,
    leftMinutes: 240,
    trackedMinutes: 150.1,
  };
  // Bug caught: words that say something else than the row's "\u22121h 30m", or seconds shown as a minute short.
  expect([stepText(step), stepText({ ...step, from: 20, to: 30, estimateMinutes: 120, leftMinutes: 30 })]).toEqual([
    { label: "1h 30m under estimate", name: "Rebuild the invoice export finished 1h 30m under its 4h estimate" },
    { label: "10m under estimate", name: "Rebuild the invoice export finished 10m under the 30m left of its 2h estimate" },
  ]);
});

describe("step labels", () => {
  const plot = { innerWidth: 600, innerHeight: 200, blocked: [] };
  // A step at x 300 from y 150 up to 90 (60 pixels), the line before it rising to its foot and flat after its top.
  const estimated = [
    { x: 0, y: 200 },
    { x: 300, y: 150 },
    { x: 300, y: 90 },
    { x: 600, y: 90 },
  ];
  const step = { x: 300, top: 90, bottom: 150, minutes: 90, width: 120 };

  test("a step's label sits left of it, beside its rise", () => {
    expect(placeStepLabels({ ...plot, steps: [step], lines: [estimated] })).toEqual([
      { left: 174, top: 113, right: 294, bottom: 127 },
    ]);
  });

  test("a step too small keeps only its marker", () => {
    // Bugs caught: a label for 10 minutes, or for a step 5 pixels high whose words would sit on the lines.
    expect(
      placeStepLabels({
        ...plot,
        steps: [
          { ...step, minutes: 10 },
          { ...step, top: 145, minutes: 60 },
        ],
        lines: [],
      }),
    ).toEqual([null, null]);
  });

  test("where the readout or a break is in the way the label goes above the step's top, on the right or else the left", () => {
    const beside = { left: 170, top: 100, right: 296, bottom: 140 };
    // Bug caught: a label drawn over the readout or a break band.
    expect(placeStepLabels({ ...plot, blocked: [beside], steps: [step], lines: [estimated] })).toEqual([
      { left: 306, top: 70, right: 426, bottom: 84 },
    ]);
    expect(
      placeStepLabels({
        ...plot,
        blocked: [beside, { left: 300, top: 0, right: 600, bottom: 200 }],
        steps: [step],
        lines: [estimated],
      }),
    ).toEqual([{ left: 174, top: 70, right: 294, bottom: 84 }]);
  });

  test("a line through a place rules it out", () => {
    // The tracked line crossing left of the step. Bug caught: the label written over a line.
    const tracked = [
      { x: 150, y: 200 },
      { x: 300, y: 100 },
    ];
    expect(placeStepLabels({ ...plot, steps: [step], lines: [estimated, tracked] })).toEqual([
      { left: 306, top: 70, right: 426, bottom: 84 },
    ]);
  });

  test("steps close together do not pile up: the larger gets the place, the other the next free one or none", () => {
    const small = { x: 310, top: 110, bottom: 130, minutes: 20, width: 120 };
    const placed = placeStepLabels({ ...plot, steps: [small, step], lines: [] });
    // Bug caught: two labels on top of each other.
    expect(placed[1]).toEqual({ left: 174, top: 113, right: 294, bottom: 127 });
    expect(placed[0]).toEqual({ left: 316, top: 90, right: 436, bottom: 104 });
  });
});
