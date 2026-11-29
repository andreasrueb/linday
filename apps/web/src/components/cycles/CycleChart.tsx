import { useMemo } from "react";
import { ParentSize } from "@visx/responsive";
import { scaleLinear } from "@visx/scale";
import { LinePath } from "@visx/shape";
import { AxisBottom, AxisLeft } from "@visx/axis";
import { GridRows } from "@visx/grid";
import { Group } from "@visx/group";
import { PatternLines } from "@visx/pattern";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { isInterval, startOfDay, type WorkdayPlan } from "@linday/shared";
import { dayChartAtom, recentEntriesAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useToday } from "@/atoms/today";
import type { ChartEntry, RunningTimer } from "@/data/Reads";
import { formatHours, formatTimeOfDay } from "@/lib/schedule";
import { dayPhase } from "@/lib/time";
import {
  type HourSpan,
  type PlotEntry,
  computeAverageCurve,
  computeCumulativeCurve,
  computeEarnedValueCurve,
  pacePoints,
  pauseSpans,
} from "./cycleChartMath";
import type { Point } from "./cycleChartMath";

interface CycleChartProps {
  day: string;
  /** Where the day's hours lie on the clock by the schedule; `null` on a day without hours. */
  plan: WorkdayPlan | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const localZone = DateTime.zoneMakeLocal();

const DAY_START = 6;
const DAY_END = 23;
const MARGIN = { top: 16, right: 12, bottom: 32, left: 36 };

// ---------------------------------------------------------------------------
// Inner chart (receives measured dimensions from ParentSize)
// ---------------------------------------------------------------------------

function CycleChartInner({
  width,
  height,
  day,
  todayCurve,
  earnedCurve,
  avgCurve,
  minHour,
  maxHour,
  maxMinutes,
  plan,
  pauses,
  isToday,
  nowHour,
}: {
  width: number;
  height: number;
  day: string;
  todayCurve: Point[];
  earnedCurve: Point[];
  avgCurve: Point[];
  minHour: number;
  maxHour: number;
  maxMinutes: number;
  plan: WorkdayPlan | null;
  /** The gaps between tracked work. */
  pauses: HourSpan[];
  isToday: boolean;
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
    const h = ((Math.round(v) % 24) + 24) % 24;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const ampm = h < 12 ? "am" : "pm";
    return `${h12}${ampm}`;
  }

  function formatMinutesTick(v: number): string {
    return `${Math.round(v / 60)}h`;
  }

  // Explicit y-axis ticks at every 2h
  const yTickValues: number[] = [];
  for (let m = 0; m <= maxMinutes; m += 120) {
    yTickValues.push(m);
  }

  const patternId = `off-hours-stripes-${day}`;
  // Off hours: before the day's usual start and after its hours are done; all of a day without hours.
  const clampX = (hour: number) => Math.min(innerWidth, Math.max(0, xScale(hour)));
  const offLeftX1 = 0;
  const offLeftX2 = plan === null ? innerWidth : clampX(plan.startMinutes / 60);
  const offRightX1 = plan === null ? innerWidth : clampX(plan.endMinutes / 60);
  const offRightX2 = innerWidth;
  const targetMinutes = plan?.targetMinutes ?? 0;

  return (
    <svg width={width} height={height} role="img" aria-label={describePlan(plan)}>
      <PatternLines
        id={patternId}
        height={5}
        width={5}
        stroke="#D4D4D4"
        strokeWidth={1}
        orientation={["diagonal"]}
      />

      <Group left={MARGIN.left} top={MARGIN.top}>
        {/* Off-hours hatched background (before the day starts) */}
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
        {/* Off-hours hatched background (after the day's hours are done) */}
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

        {/* The usual break of the schedule, where it has a time */}
        {plan !== null && plan.pause !== null && (
          <rect
            x={clampX(plan.pause.startMinutes / 60)}
            y={0}
            width={Math.max(0, clampX(plan.pause.endMinutes / 60) - clampX(plan.pause.startMinutes / 60))}
            height={innerHeight}
            fill="#E0F2FE"
            stroke="#7DD3FC"
            strokeWidth={1}
            strokeDasharray="3 3"
            opacity={0.7}
          />
        )}

        {/* The pauses taken: the gaps between tracked work */}
        {pauses.map((span) => (
          <rect
            key={span.from}
            x={clampX(span.from)}
            y={0}
            width={Math.max(0, clampX(span.to) - clampX(span.from))}
            height={innerHeight}
            fill="#7DD3FC"
            opacity={0.3}
          />
        ))}

        {/* Grid rows */}
        <GridRows
          scale={yScale}
          width={innerWidth}
          stroke="#E8E8E8"
          strokeWidth={0.5}
          tickValues={yTickValues}
        />

        {/* The day's hours as a dashed line; a day without hours has none */}
        {targetMinutes > 0 && (
          <line
            x1={0}
            y1={yScale(targetMinutes)}
            x2={innerWidth}
            y2={yScale(targetMinutes)}
            stroke="#6B6B6B"
            strokeWidth={1}
            strokeDasharray="6 4"
            opacity={0.4}
          />
        )}

        {/* Ideal pace line: 1h elapsed = 1h worked from the usual start, flat during the usual break */}
        {plan !== null && (
          <LinePath
            data={pacePoints(plan)}
            x={(d) => xScale(d.x)}
            y={(d) => yScale(d.y)}
            stroke="#D4D4D4"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        )}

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
            cx={xScale(earnedCurve.at(-1)!.x)}
            cy={yScale(earnedCurve.at(-1)!.y)}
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
            cx={xScale(todayCurve.at(-1)!.x)}
            cy={yScale(todayCurve.at(-1)!.y)}
            r={3.5}
            fill="#5E6AD2"
          />
        )}

        {/* "Now" marker */}
        {isToday && nowHour >= minHour && nowHour <= maxHour && (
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

/** The chart's name for assistive technology: the day's hours and where they lie on the clock. */
const describePlan = (plan: WorkdayPlan | null): string => {
  if (plan === null) return "Tracked time on a day without hours";
  const pause =
    plan.pause === null
      ? ""
      : `, break ${formatTimeOfDay(plan.pause.startMinutes)} to ${formatTimeOfDay(plan.pause.endMinutes)}`;
  return `Tracked time against ${formatHours(plan.targetMinutes)}, ${formatTimeOfDay(plan.startMinutes)} to ${formatTimeOfDay(plan.endMinutes % 1440)}${pause}`;
};

/** Interval entries as the chart plots them; duration-only time has no place on a clock axis. */
const toPlotEntries = (entries: ReadonlyArray<ChartEntry>): PlotEntry[] =>
  entries.flatMap((entry) =>
    isInterval(entry)
      ? [
          {
            taskId: entry.taskId,
            done: entry.doneDay === entry.day,
            estimateMinutes: entry.estimateMinutes,
            startedAtMs: entry.startedAtMs,
            endedAtMs: entry.endedAtMs,
          },
        ]
      : [],
  );

/**
 * The running segment's part on `day`, as an open entry. None when it started
 * on an earlier day: it stopped at that day's midnight.
 */
const runningEntry = (running: RunningTimer | null, day: string): PlotEntry[] =>
  running === null || running.runningSinceMs < startOfDay(day, localZone)
    ? []
    : [
        {
          taskId: running.taskId,
          done: false,
          estimateMinutes: null,
          startedAtMs: running.runningSinceMs,
          endedAtMs: null,
        },
      ];

export function CycleChart({ day, plan }: CycleChartProps) {
  const targetMinutes = plan?.targetMinutes ?? 0;
  const planStartHour = plan === null ? DAY_START : Math.floor(plan.startMinutes / 60);
  const currentResult = useAtomValue(dayChartAtom(day));
  const recentResult = useAtomValue(recentEntriesAtom(day));
  const today = useToday();
  const isToday = dayPhase(day, today) === "today";
  const entries = useMemo(
    () =>
      AsyncResult.match(currentResult, {
        onInitial: () => [],
        onFailure: () => [],
        onSuccess: ({ value }) => [
          ...toPlotEntries(value.entries),
          ...(isToday ? runningEntry(value.running, day) : []),
        ],
      }),
    [currentResult, isToday, day],
  );
  const recentEntries = useMemo(
    () => toPlotEntries(AsyncResult.getOrElse(recentResult, () => [])),
    [recentResult],
  );

  const nowMillis = useNow(isToday);
  const now = useMemo(
    () => DateTime.makeZonedUnsafe(nowMillis, { timeZone: localZone }),
    [nowMillis],
  );
  const nowHour = DateTime.getPart(now, "hour") + DateTime.getPart(now, "minute") / 60;

  const { todayCurve, earnedCurve, avgCurve, minHour, maxHour, maxMinutes } = useMemo(() => {
    const todayCurve = computeCumulativeCurve(entries, isToday, now);
    const earnedCurve = computeEarnedValueCurve(entries, isToday, now);
    const avgCurve = computeAverageCurve(recentEntries, localZone);

    // An early start widens the day to the left.
    const min = Math.min(DAY_START, planStartHour);
    let max = DAY_END;
    for (const p of todayCurve) max = Math.max(max, Math.ceil(p.x));
    for (const p of earnedCurve) max = Math.max(max, Math.ceil(p.x));
    if (isToday) max = Math.max(max, Math.ceil(nowHour));

    // Always show at least 10h, and two hours above the day's hours for overtime
    let maxMin = Math.max(10 * 60, targetMinutes + 120);
    for (const p of todayCurve) maxMin = Math.max(maxMin, p.y);
    for (const p of earnedCurve) maxMin = Math.max(maxMin, p.y);
    for (const p of avgCurve) maxMin = Math.max(maxMin, p.y);
    maxMin = Math.ceil(maxMin / 60) * 60;

    return { todayCurve, earnedCurve, avgCurve, minHour: min, maxHour: max, maxMinutes: maxMin };
  }, [entries, recentEntries, isToday, now, nowHour, targetMinutes, planStartHour]);
  const pauses = useMemo(() => pauseSpans(entries, isToday, now), [entries, isToday, now]);

  if (AsyncResult.isFailure(currentResult) || AsyncResult.isFailure(recentResult)) {
    return (
      <div className="flex h-52 items-center justify-center text-[11px] text-destructive">
        The chart could not be loaded.
      </div>
    );
  }

  if (AsyncResult.isInitial(currentResult) || AsyncResult.isInitial(recentResult)) {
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
          day={day}
          todayCurve={todayCurve}
          earnedCurve={earnedCurve}
          avgCurve={avgCurve}
          minHour={minHour}
          maxHour={maxHour}
          maxMinutes={maxMinutes}
          plan={plan}
          pauses={pauses}
          isToday={isToday}
          nowHour={nowHour}
        />
      )}
    </ParentSize>
  );
}
