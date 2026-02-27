import { useMemo } from "react";
import { isToday, parseISO } from "date-fns";
import { ParentSize } from "@visx/responsive";
import { scaleLinear } from "@visx/scale";
import { LinePath } from "@visx/shape";
import { AxisBottom, AxisLeft } from "@visx/axis";
import { GridRows } from "@visx/grid";
import { Group } from "@visx/group";
import { PatternLines } from "@visx/pattern";
import { useCycleTimeEntries } from "@/hooks/useCycleTimeEntries";
import { useRecentCycleTimeEntries } from "@/hooks/useRecentCycleTimeEntries";
import type { CycleTimeEntry } from "@/lib/types";

interface CycleChartProps {
  cycleId: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DAY_START = 6;
const DAY_END = 23;
const CORE_START = 9;
const CORE_END = 17;
const TARGET_HOURS = 8;
const MARGIN = { top: 16, right: 12, bottom: 32, left: 36 };

// ---------------------------------------------------------------------------
// Data helpers (unchanged)
// ---------------------------------------------------------------------------

function toFractionalHour(iso: string): number {
  const d = new Date(iso);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function toCycleId(iso: string): string {
  return iso.slice(0, 10);
}

type Point = { x: number; y: number };

function computeCumulativeCurve(
  entries: CycleTimeEntry[],
  isTodayCycle: boolean,
  nowHour: number,
): Point[] {
  if (entries.length === 0) return [];

  const sorted = [...entries].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime(),
  );

  const points: Point[] = [];
  let cumulative = 0;

  for (const entry of sorted) {
    const start = toFractionalHour(entry.startedAt);
    const end = entry.endedAt
      ? toFractionalHour(entry.endedAt)
      : isTodayCycle
        ? nowHour
        : start;

    points.push({ x: start, y: cumulative });
    const durationMinutes = Math.max(0, (end - start) * 60);
    cumulative += durationMinutes;
    points.push({ x: end, y: cumulative });
  }

  if (isTodayCycle && points.length > 0) {
    const last = points[points.length - 1];
    if (last.x < nowHour) {
      points.push({ x: nowHour, y: cumulative });
    }
  }

  return points;
}

function computeAverageCurve(entries: CycleTimeEntry[]): Point[] {
  if (entries.length === 0) return [];

  const byCycle = new Map<string, CycleTimeEntry[]>();
  for (const entry of entries) {
    const cid = toCycleId(entry.startedAt);
    const list = byCycle.get(cid) ?? [];
    list.push(entry);
    byCycle.set(cid, list);
  }

  if (byCycle.size === 0) return [];

  const curves: Point[][] = [];
  for (const dayEntries of byCycle.values()) {
    curves.push(computeCumulativeCurve(dayEntries, false, 0));
  }

  const SAMPLE_INTERVAL = 5 / 60;
  const samplePoints: Point[] = [];

  for (let h = 0; h <= 24; h += SAMPLE_INTERVAL) {
    let sum = 0;
    let count = 0;
    for (const curve of curves) {
      if (curve.length === 0) continue;
      sum += interpolateCurve(curve, h);
      count++;
    }
    if (count > 0) {
      samplePoints.push({ x: h, y: sum / count });
    }
  }

  return samplePoints;
}

/**
 * Compute the "earned value" curve. Follows the real working time (violet) line
 * exactly while a task is being worked on. When a completed task's last time
 * entry ends, the orange line's baseline shifts so the *next* segment starts
 * from the task's estimate rather than actual time spent.
 *
 * Fast work (1h actual on a 2h estimate) → the line jumps UP at completion (stairs).
 * Slow work (2h actual on a 1h estimate) → the line drops DOWN at completion (sawteeth).
 */
function computeEarnedValueCurve(
  entries: CycleTimeEntry[],
  isTodayCycle: boolean,
  nowHour: number,
): Point[] {
  if (entries.length === 0) return [];

  // Pre-compute per-cycleItem: total actual minutes worked and estimate
  const itemActual = new Map<string, number>(); // cycleItemId → total actual minutes
  const itemMeta = new Map<
    string,
    { status: string; estimateMinutes: number | null; lastEndHour: number }
  >();

  for (const entry of entries) {
    const start = toFractionalHour(entry.startedAt);
    const end = entry.endedAt
      ? toFractionalHour(entry.endedAt)
      : isTodayCycle
        ? nowHour
        : start;
    const dur = Math.max(0, (end - start) * 60);

    itemActual.set(entry.cycleItemId, (itemActual.get(entry.cycleItemId) ?? 0) + dur);

    const existing = itemMeta.get(entry.cycleItemId);
    if (existing) {
      if (entry.endedAt) {
        existing.lastEndHour = Math.max(existing.lastEndHour, end);
      }
    } else {
      itemMeta.set(entry.cycleItemId, {
        status: entry.cycleItemStatus,
        estimateMinutes: entry.estimateMinutes,
        lastEndHour: entry.endedAt ? end : -1,
      });
    }
  }

  // Build a set of completion events: at what hour does a cycle item finish,
  // and what is the offset adjustment (estimate - actual)?
  // Only for completed items with estimates.
  const completionOffsets = new Map<string, { hour: number; delta: number }>();
  for (const [itemId, meta] of itemMeta) {
    if (
      meta.status !== "done" ||
      meta.estimateMinutes == null ||
      meta.estimateMinutes <= 0 ||
      meta.lastEndHour < 0
    )
      continue;
    const actual = itemActual.get(itemId) ?? 0;
    completionOffsets.set(itemId, {
      hour: meta.lastEndHour,
      delta: meta.estimateMinutes - actual,
    });
  }

  // Process entries chronologically (same order as the violet line).
  // Track an offset that accumulates whenever a completed item's last entry ends.
  const sorted = [...entries].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime(),
  );

  const points: Point[] = [];
  let offset = 0; // accumulated (estimate - actual) from finished items
  let realCumulative = 0; // same as violet line's cumulative

  // Track which cycle items have already had their offset applied
  const appliedOffsets = new Set<string>();

  for (const entry of sorted) {
    const start = toFractionalHour(entry.startedAt);
    const end = entry.endedAt
      ? toFractionalHour(entry.endedAt)
      : isTodayCycle
        ? nowHour
        : start;

    // Flat segment (idle gap) — orange tracks violet
    points.push({ x: start, y: realCumulative + offset });

    // Rising segment (working) — orange rises in parallel with violet
    const durationMinutes = Math.max(0, (end - start) * 60);
    realCumulative += durationMinutes;
    points.push({ x: end, y: realCumulative + offset });

    // If this is the last entry for a completed item, apply the offset
    const completion = completionOffsets.get(entry.cycleItemId);
    if (
      completion &&
      !appliedOffsets.has(entry.cycleItemId) &&
      entry.endedAt &&
      Math.abs(toFractionalHour(entry.endedAt) - completion.hour) < 0.001
    ) {
      offset += completion.delta;
      appliedOffsets.add(entry.cycleItemId);
      // Add the jump point at the same x
      points.push({ x: end, y: realCumulative + offset });
    }
  }

  // Extend to now if today
  if (isTodayCycle && points.length > 0) {
    const last = points[points.length - 1];
    if (last.x < nowHour) {
      points.push({ x: nowHour, y: realCumulative + offset });
    }
  }

  return points;
}

function interpolateCurve(curve: Point[], xVal: number): number {
  if (curve.length === 0) return 0;
  if (xVal <= curve[0].x) return curve[0].y;
  if (xVal >= curve[curve.length - 1].x) return curve[curve.length - 1].y;

  for (let i = 1; i < curve.length; i++) {
    if (xVal <= curve[i].x) {
      const { x: x0, y: y0 } = curve[i - 1];
      const { x: x1, y: y1 } = curve[i];
      if (x1 === x0) return y0;
      const t = (xVal - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }

  return curve[curve.length - 1].y;
}

// ---------------------------------------------------------------------------
// Inner chart (receives measured dimensions from ParentSize)
// ---------------------------------------------------------------------------

function CycleChartInner({
  width,
  height,
  cycleId,
  todayCurve,
  earnedCurve,
  avgCurve,
  minHour,
  maxHour,
  maxMinutes,
  isTodayCycle,
  nowHour,
}: {
  width: number;
  height: number;
  cycleId: string;
  todayCurve: Point[];
  earnedCurve: Point[];
  avgCurve: Point[];
  minHour: number;
  maxHour: number;
  maxMinutes: number;
  isTodayCycle: boolean;
  nowHour: number;
}) {
  if (width < 10) return null;

  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = height - MARGIN.top - MARGIN.bottom;

  const xScale = scaleLinear<number>({
    domain: [minHour, maxHour],
    range: [0, innerWidth],
  });

  const yScale = scaleLinear<number>({
    domain: [0, maxMinutes],
    range: [innerHeight, 0],
  });

  function formatHourTick(v: number): string {
    const h = Math.round(v);
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const ampm = h < 12 || h === 24 ? "am" : "pm";
    return `${h12}${ampm}`;
  }

  function formatMinutesTick(v: number): string {
    return `${Math.round(v / 60)}h`;
  }

  // Explicit y-axis ticks at every 2h, always including the 8h target
  const yTickValues: number[] = [];
  for (let m = 0; m <= maxMinutes; m += 120) {
    yTickValues.push(m);
  }

  const patternId = `off-hours-stripes-${cycleId}`;
  // Non-core zones: before CORE_START and after CORE_END
  const offLeftX1 = 0;
  const offLeftX2 = xScale(CORE_START);
  const offRightX1 = xScale(CORE_END);
  const offRightX2 = innerWidth;

  return (
    <svg width={width} height={height}>
      <PatternLines
        id={patternId}
        height={5}
        width={5}
        stroke="#D4D4D4"
        strokeWidth={1}
        orientation={["diagonal"]}
      />

      <Group left={MARGIN.left} top={MARGIN.top}>
        {/* Off-hours hatched background (before 9am) */}
        {offLeftX2 > offLeftX1 && (
          <rect
            x={offLeftX1}
            y={0}
            width={offLeftX2 - offLeftX1}
            height={innerHeight}
            fill={`url(#${patternId})`}
            opacity={0.4}
          />
        )}
        {/* Off-hours hatched background (after 5pm) */}
        {offRightX2 > offRightX1 && (
          <rect
            x={offRightX1}
            y={0}
            width={offRightX2 - offRightX1}
            height={innerHeight}
            fill={`url(#${patternId})`}
            opacity={0.4}
          />
        )}

        {/* Grid rows */}
        <GridRows
          scale={yScale}
          width={innerWidth}
          stroke="#E8E8E8"
          strokeWidth={0.5}
          tickValues={yTickValues}
        />

        {/* 8h target dashed line */}
        <line
          x1={0}
          y1={yScale(TARGET_HOURS * 60)}
          x2={innerWidth}
          y2={yScale(TARGET_HOURS * 60)}
          stroke="#6B6B6B"
          strokeWidth={1}
          strokeDasharray="6 4"
          opacity={0.4}
        />

        {/* Ideal pace line: 1h elapsed = 1h worked, 9am→5pm */}
        <line
          x1={xScale(CORE_START)}
          y1={yScale(0)}
          x2={xScale(CORE_END)}
          y2={yScale(TARGET_HOURS * 60)}
          stroke="#D4D4D4"
          strokeWidth={1}
          strokeDasharray="4 3"
        />

        {/* 7-day average line */}
        {avgCurve.length > 1 && (
          <LinePath
            data={avgCurve.filter((p) => p.x >= minHour && p.x <= maxHour)}
            x={(d) => xScale(d.x)}
            y={(d) => yScale(d.y)}
            stroke="#5E6AD2"
            strokeWidth={1.5}
            strokeDasharray="5 3"
            strokeOpacity={0.5}
          />
        )}

        {/* Earned value line (estimate credit on task completion) */}
        {earnedCurve.length > 1 && (
          <LinePath
            data={earnedCurve}
            x={(d) => xScale(d.x)}
            y={(d) => yScale(d.y)}
            stroke="#F59E0B"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {/* Dot at end of earned value line */}
        {earnedCurve.length > 0 && (
          <circle
            cx={xScale(earnedCurve[earnedCurve.length - 1].x)}
            cy={yScale(earnedCurve[earnedCurve.length - 1].y)}
            r={3.5}
            fill="#F59E0B"
          />
        )}

        {/* Today's cumulative line */}
        {todayCurve.length > 1 && (
          <LinePath
            data={todayCurve}
            x={(d) => xScale(d.x)}
            y={(d) => yScale(d.y)}
            stroke="#5E6AD2"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {/* Dot at end of today's line */}
        {todayCurve.length > 0 && (
          <circle
            cx={xScale(todayCurve[todayCurve.length - 1].x)}
            cy={yScale(todayCurve[todayCurve.length - 1].y)}
            r={3.5}
            fill="#5E6AD2"
          />
        )}

        {/* "Now" marker */}
        {isTodayCycle && nowHour >= minHour && nowHour <= maxHour && (
          <line
            x1={xScale(nowHour)}
            y1={0}
            x2={xScale(nowHour)}
            y2={innerHeight}
            stroke="#E5484D"
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.6}
          />
        )}

        {/* Bottom axis */}
        <AxisBottom
          top={innerHeight}
          scale={xScale}
          tickFormat={(v) => formatHourTick(v as number)}
          stroke="#E8E8E8"
          tickStroke="#E8E8E8"
          tickLabelProps={{
            fill: "#6B6B6B",
            fontSize: 10,
            fontFamily: "Inter, system-ui, sans-serif",
            textAnchor: "middle",
          }}
          numTicks={Math.min(Math.floor((maxHour - minHour) / 1), 12)}
          hideTicks={false}
          tickLength={4}
        />

        {/* Left axis */}
        <AxisLeft
          scale={yScale}
          tickFormat={(v) => formatMinutesTick(v as number)}
          stroke="#E8E8E8"
          tickStroke="#E8E8E8"
          tickLabelProps={{
            fill: "#6B6B6B",
            fontSize: 10,
            fontFamily: "Inter, system-ui, sans-serif",
            textAnchor: "end",
            dx: -4,
            dy: 3,
          }}
          tickValues={yTickValues}
          hideTicks={false}
          tickLength={4}
        />
      </Group>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Outer component (data fetching + responsive wrapper)
// ---------------------------------------------------------------------------

export function CycleChart({ cycleId }: CycleChartProps) {
  const { entries, loading: loadingCurrent } = useCycleTimeEntries(cycleId);
  const { entries: recentEntries, loading: loadingRecent } =
    useRecentCycleTimeEntries(cycleId);

  const isTodayCycle = isToday(parseISO(cycleId));
  const now = new Date();
  const nowHour = now.getHours() + now.getMinutes() / 60;

  const { todayCurve, earnedCurve, avgCurve, minHour, maxHour, maxMinutes } = useMemo(() => {
    const todayCurve = computeCumulativeCurve(entries, isTodayCycle, nowHour);
    const earnedCurve = computeEarnedValueCurve(entries, isTodayCycle, nowHour);
    const avgCurve = computeAverageCurve(recentEntries);

    const min = DAY_START;
    const max = DAY_END;

    // Always show at least 10h to leave room for overtime above the 8h target
    const OVERTIME_HEADROOM = 10 * 60;
    let maxMin = OVERTIME_HEADROOM;
    for (const p of todayCurve) maxMin = Math.max(maxMin, p.y);
    for (const p of earnedCurve) maxMin = Math.max(maxMin, p.y);
    for (const p of avgCurve) maxMin = Math.max(maxMin, p.y);
    maxMin = Math.ceil(maxMin / 60) * 60;

    return { todayCurve, earnedCurve, avgCurve, minHour: min, maxHour: max, maxMinutes: maxMin };
  }, [entries, recentEntries, isTodayCycle, nowHour]);

  if (loadingCurrent || loadingRecent) {
    return (
      <div className="flex h-52 items-center justify-center text-[11px] text-muted-foreground">
        Loading chart...
      </div>
    );
  }

  if (entries.length === 0 && recentEntries.length === 0) {
    return (
      <div className="flex h-52 items-center justify-center text-[11px] text-muted-foreground">
        No time data yet
      </div>
    );
  }

  return (
    <ParentSize debounceTime={10}>
      {({ width }) => (
        <CycleChartInner
          width={width}
          height={208}
          cycleId={cycleId}
          todayCurve={todayCurve}
          earnedCurve={earnedCurve}
          avgCurve={avgCurve}
          minHour={minHour}
          maxHour={maxHour}
          maxMinutes={maxMinutes}
          isTodayCycle={isTodayCycle}
          nowHour={nowHour}
        />
      )}
    </ParentSize>
  );
}
