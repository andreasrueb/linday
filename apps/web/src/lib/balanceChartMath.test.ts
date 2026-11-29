import { expect, test } from "bun:test";
import type { BalanceDay } from "@linday/shared";
import { balanceChartLayout, hoverIndex, tooltipPosition } from "./balanceChartMath";

const day = (date: string, balanceMinutes: number): BalanceDay => ({
  day: date,
  scheduledMinutes: 480,
  offMinutes: 0,
  targetMinutes: 480,
  workedMinutes: 480,
  correctionMinutes: 0,
  balanceMinutes,
});

// Three days, 252 wide: x runs from 44 to 244 (100 a day), y from 8 to 140 (132 high).
const days = [day("2026-10-31", -180), day("2026-11-01", 0), day("2026-11-02", 720)];
const layout = balanceChartLayout(days, 252);

test("the scale is whole steps around the balance and zero, and the line and area join the days", () => {
  // From −3h to +12h the step is 5h: −5 to +15.
  expect(layout.ticks).toEqual([-5, 0, 5, 10, 15]);
  expect([layout.y(15), layout.zero, layout.y(-5)]).toEqual([8, 107, 140]);
  expect(layout.line).toBe("M44.0,126.8 L144.0,107.0 L244.0,27.8");
  expect(layout.area).toBe("M44,107 L44.0,126.8 L144.0,107.0 L244.0,27.8 L244,107 Z");
  // A month starts on the second day.
  expect(layout.monthStarts).toEqual([1]);
  expect(layout.barWidth).toBe(6);
  // Always over: zero stays on the scale, one step below.
  expect(balanceChartLayout([day("2026-11-01", 120), day("2026-11-02", 240)], 252).ticks).toEqual([-1, 0, 1, 2, 3, 4]);
});

test("the pointer picks the nearest day, the first or last beyond the plot, and the box stays inside the chart", () => {
  expect([0, 44, 93, 95, 230, 400].map((offsetX) => hoverIndex(layout, days.length, offsetX))).toEqual([0, 0, 0, 1, 2, 2]);
  const first = tooltipPosition(layout, 0, -180, 252);
  expect(first.left).toBe(0);
  expect(first.top).toBeCloseTo(126.8 - 74);
  expect(tooltipPosition(layout, 2, 720, 252)).toEqual({ left: 52, top: -8 });
});
