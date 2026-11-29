import type { BalanceDay } from "@linday/shared";
import { formatBalance } from "@/lib/balance";
import { linearScale, linearTicks } from "./chartScale";

/*
 * Where the balance chart puts things: the scale of hours, the line and the
 * area under it, the grid, the month names, the time off marks and the day a
 * pointer is over. Pure: the chart draws what it returns.
 */

export const BALANCE_CHART_HEIGHT = 170;
export const BALANCE_MARGIN = { top: 8, right: 8, bottom: 30, left: 44 } as const;

/** Narrower than this, the chart draws nothing. */
export const MIN_CHART_WIDTH = 80;

/** A step of whole hours that gives about four grid lines. */
const stepOf = (spanHours: number): number =>
  [1, 2, 5, 10, 20, 50, 100, 200, 500].find((step) => spanHours / step <= 5) ?? 1000;

export interface BalanceChartLayout {
  readonly innerWidth: number;
  readonly innerHeight: number;
  /** The grid lines, in hours, from the bottom up; 0 among them. */
  readonly ticks: ReadonlyArray<number>;
  /** The y of the zero line, which splits over (above) from short (below). */
  readonly zero: number;
  /** The balance at the end of each day. */
  readonly line: string;
  /** The area between the line and zero. */
  readonly area: string;
  /** The days that start a month, by index, where the month is named. */
  readonly monthStarts: ReadonlyArray<number>;
  /** The width of a day's time off mark. */
  readonly barWidth: number;
  readonly x: (index: number) => number;
  /** The y of a balance in hours. */
  readonly y: (hours: number) => number;
}

/** The chart of at least two `days` drawn `width` wide. */
export const balanceChartLayout = (days: ReadonlyArray<BalanceDay>, width: number): BalanceChartLayout => {
  const hours = days.map((day) => day.balanceMinutes / 60);
  const step = stepOf(Math.max(...hours, 1) - Math.min(...hours, -1));
  const yMax = Math.ceil(Math.max(...hours, 1) / step) * step;
  const yMin = Math.floor(Math.min(...hours, -1) / step) * step;
  const innerWidth = width - BALANCE_MARGIN.left - BALANCE_MARGIN.right;
  const innerHeight = BALANCE_CHART_HEIGHT - BALANCE_MARGIN.top - BALANCE_MARGIN.bottom;
  const x = linearScale([0, days.length - 1], [BALANCE_MARGIN.left, BALANCE_MARGIN.left + innerWidth]);
  const y = linearScale([yMax, yMin], [BALANCE_MARGIN.top, BALANCE_MARGIN.top + innerHeight]);
  const zero = y(0);
  const points = days.map((day, index) => `${x(index).toFixed(1)},${y(day.balanceMinutes / 60).toFixed(1)}`).join(" L");
  return {
    innerWidth,
    innerHeight,
    // The span is a whole number of round steps, so they are the ticks d3 chooses for that many.
    ticks: linearTicks(yMin, yMax, (yMax - yMin) / step),
    zero,
    line: `M${points}`,
    area: `M${x(0)},${zero} L${points} L${x(days.length - 1)},${zero} Z`,
    monthStarts: days.flatMap((day, index) => (day.day.endsWith("-01") ? [index] : [])),
    barWidth: Math.max(1.5, Math.min(6, innerWidth / days.length - 0.5)),
    x,
    y,
  };
};

/** The chart's name: from its first day to its last, and the balance now. */
export const balanceChartLabel = (days: ReadonlyArray<BalanceDay>): string =>
  `Balance from ${days[0]!.day} to ${days.at(-1)!.day}, now ${formatBalance(days.at(-1)!.balanceMinutes)}`;

/** The day nearest to `offsetX`, the pointer's distance from the chart's left edge. */
export const hoverIndex = (layout: BalanceChartLayout, count: number, offsetX: number): number => {
  const index = Math.round(((offsetX - BALANCE_MARGIN.left) / layout.innerWidth) * (count - 1));
  return Math.max(0, Math.min(count - 1, index));
};

/** Where the hovered day's box goes: above its point, kept inside the chart's width. */
export const tooltipPosition = (
  layout: BalanceChartLayout,
  index: number,
  balanceMinutes: number,
  width: number,
): { readonly left: number; readonly top: number } => ({
  left: Math.min(Math.max(layout.x(index) - 90, 0), width - 200),
  top: Math.max(layout.y(balanceMinutes / 60) - 74, -8),
});
