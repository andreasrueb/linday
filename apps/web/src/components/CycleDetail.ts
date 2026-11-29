import * as Component from "@effect/ui/Component";
import * as Mount from "@effect/ui/Mount";
import * as UiSchema from "@effect/ui/UiSchema";
import type * as View from "@effect/ui/View";
import * as Html from "@effect/ui/html/Html";
import { pausedMs, runningMsOn, type WorkdayPlan, workdayPlanOn } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CHART_HEIGHT,
  chartBounds,
  DAY_START,
  describePlan,
  formatHourTick,
  formatMinutesTick,
  hourTicks,
  MARGIN,
  minuteTicks,
  offHours,
  runningEntry,
  toPlotEntries,
} from "@/lib/cycleChartLayout";
import { linearScale } from "@/lib/chartScale";
import {
  computeAverageCurve,
  computeCumulativeCurve,
  computeEarnedValueCurve,
  type HourSpan,
  pacePoints,
  type Point,
} from "@/lib/cycleChartMath";
import { pauseSpans } from "@/lib/cycleChartMath";
import { type ChartEntry, DayStat } from "@/data/Reads";
import { memoLast } from "@/lib/memo";
import { formatMinutes, formatMs, formatTaskCount, localDayOf } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { EVERY_MINUTE, elapsedSince } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { GetWorkSchedules } from "../io/schedule";
import { GetDayChart, GetRecentEntries } from "../io/tasks";
import { TrackWidth } from "../ui/trackWidth";
import { ProgressRing } from "./ProgressRing";
import { Placeholder } from "../ui/Placeholder";
import { workSpans } from "@/lib/dayHours";

const localZone = DateTime.zoneMakeLocal();

const AXIS_FONT = "Inter, system-ui, sans-serif";
const AXIS = "#E8E8E8";
const LABEL = "#6B6B6B";

export const CycleDetailMessage = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
});
export type CycleDetailMessage = typeof CycleDetailMessage.Type;

const CycleDetailDef = Html.component({
  name: "CycleDetail",
  props: Schema.Struct({ stat: DayStat, today: Schema.String }),
  model: Schema.Struct({
    /** The chart's width, once measured. */
    width: Schema.NullOr(Schema.Number),
  }),
  message: CycleDetailMessage,
  queries: {
    chart: { query: GetDayChart, args: ({ props }) => ({ day: props.stat.day }) },
    recent: { query: GetRecentEntries, args: ({ props }) => ({ day: props.stat.day }) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    /**
     * The time the chart is drawn at, and the running timer counted to: its
     * time to the second in its first minute, else by the minute (a pixel of
     * the chart is more than one).
     */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const since = AsyncResult.getOrElse(queries.chart, () => null)?.running?.runningSinceMs;
        return since === undefined ? EVERY_MINUTE : elapsedSince(since);
      },
    },
  },
});

/** `d` of a line through `points`, straight from point to point. */
const linePath = (points: ReadonlyArray<Point>, x: (v: number) => number, y: (v: number) => number) =>
  points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.x)},${y(p.y)}`).join("");

interface ChartData {
  readonly day: string;
  readonly width: number;
  readonly plan: WorkdayPlan | null;
  readonly todayCurve: ReadonlyArray<Point>;
  readonly earnedCurve: ReadonlyArray<Point>;
  readonly avgCurve: ReadonlyArray<Point>;
  readonly pauses: ReadonlyArray<HourSpan>;
  readonly minHour: number;
  readonly maxHour: number;
  readonly maxMinutes: number;
  readonly isToday: boolean;
  readonly nowHour: number;
}

/** The day's chart in plain SVG. */
const ChartSvg = (h: Html.H<CycleDetailMessage>, data: ChartData) => {
  const { width, plan, todayCurve, earnedCurve, avgCurve, pauses, minHour, maxHour, maxMinutes, isToday, nowHour } =
    data;
  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = linearScale([minHour, maxHour], [0, innerWidth]);
  const y = linearScale([0, maxMinutes], [innerHeight, 0]);
  const clampX = (hour: number) => Math.min(innerWidth, Math.max(0, x(hour)));
  const off = offHours(plan, x, innerWidth);
  const patternId = `off-hours-stripes-${data.day}`;
  const yTicks = minuteTicks(maxMinutes);
  const targetMinutes = plan?.targetMinutes ?? 0;
  const span = (from: number, to: number, attrs: Record<string, string>) =>
    h.rect.attrs({ x: String(from), y: "0", width: String(to - from), height: String(innerHeight), ...attrs });
  const line = (
    points: ReadonlyArray<Point>,
    stroke: string,
    attrs: Record<string, string> = {},
  ) => h.path.attrs({ d: linePath(points, x, y), fill: "transparent", stroke, ...attrs });
  const dot = (point: Point, fill: string) =>
    h.circle.attrs({ cx: String(x(point.x)), cy: String(y(point.y)), r: "3.5", fill });
  const crisp = (x1: number, y1: number, x2: number, y2: number, stroke: string, strokeWidth: string) =>
    h.line.attrs({
      x1: String(x1),
      y1: String(y1),
      x2: String(x2),
      y2: String(y2),
      fill: "transparent",
      "shape-rendering": "crispEdges",
      stroke,
      "stroke-width": strokeWidth,
    });
  const label = (text: string, at: { readonly x: number; readonly y: number; readonly anchor: "middle" | "end" }) =>
    h.svgText
      .attrs({
        x: String(at.x),
        y: String(at.y),
        fill: LABEL,
        "font-size": "10",
        "font-family": AXIS_FONT,
        "text-anchor": at.anchor,
      })
      .children(text);
  const lastToday = todayCurve.at(-1);
  const lastEarned = earnedCurve.at(-1);

  return h.svg
    .attrs({ width: String(width), height: String(CHART_HEIGHT), role: "img", "aria-label": describePlan(plan) })
    .children(
      h.defs.children(
        h.pattern.attrs({ id: patternId, width: "5", height: "5", patternUnits: "userSpaceOnUse" }).children(
          h.path.attrs({
            d: "M 0,5 l 5,-5 M -1.25,1.25 l 2.5,-2.5 M 3.75,6.25 l 2.5,-2.5",
            stroke: "#D4D4D4",
            "stroke-width": "1",
            "stroke-linecap": "square",
            "shape-rendering": "auto",
          }),
        ),
      ),
      h.g.attr("transform", `translate(${MARGIN.left}, ${MARGIN.top})`).children(
        // Off hours: before the day starts and after its hours are done.
        off.leftTo > 0 && span(0, off.leftTo, { fill: `url(#${patternId})`, opacity: "0.4" }),
        innerWidth > off.rightFrom && span(off.rightFrom, innerWidth, { fill: `url(#${patternId})`, opacity: "0.4" }),
        // The usual break of the schedule, where it has a time.
        plan !== null &&
          plan.pause !== null &&
          h.rect.attrs({
            x: String(clampX(plan.pause.startMinutes / 60)),
            y: "0",
            width: String(Math.max(0, clampX(plan.pause.endMinutes / 60) - clampX(plan.pause.startMinutes / 60))),
            height: String(innerHeight),
            fill: "#E0F2FE",
            stroke: "#7DD3FC",
            "stroke-width": "1",
            "stroke-dasharray": "3 3",
            opacity: "0.7",
          }),
        // The pauses taken: the gaps between tracked work.
        pauses.map((pause) =>
          h.rect.key(String(pause.from)).attrs({
            x: String(clampX(pause.from)),
            y: "0",
            width: String(Math.max(0, clampX(pause.to) - clampX(pause.from))),
            height: String(innerHeight),
            fill: "#7DD3FC",
            opacity: "0.3",
          }),
        ),
        h.g.children(yTicks.map((minutes) => crisp(0, y(minutes), innerWidth, y(minutes), AXIS, "0.5"))),
        // The day's hours as a dashed line; a day without hours has none.
        targetMinutes > 0 &&
          h.line.attrs({
            x1: "0",
            y1: String(y(targetMinutes)),
            x2: String(innerWidth),
            y2: String(y(targetMinutes)),
            stroke: LABEL,
            "stroke-width": "1",
            "stroke-dasharray": "6 4",
            opacity: "0.4",
          }),
        // Ideal pace: an hour worked per hour from the usual start, flat during the usual break.
        plan !== null && line(pacePoints(plan), "#D4D4D4", { "stroke-width": "1", "stroke-dasharray": "4 3" }),
        // The average of the last days with time.
        avgCurve.length > 1 &&
          line(
            avgCurve.filter((p) => p.x >= minHour && p.x <= maxHour),
            "#5E6AD2",
            { "stroke-width": "1.5", "stroke-dasharray": "5 3", "stroke-opacity": "0.5" },
          ),
        // Estimates earned by finishing tasks.
        earnedCurve.length > 1 &&
          line(earnedCurve, "#F59E0B", { "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }),
        lastEarned !== undefined && dot(lastEarned, "#F59E0B"),
        // The time worked.
        todayCurve.length > 1 &&
          line(todayCurve, "#5E6AD2", { "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }),
        lastToday !== undefined && dot(lastToday, "#5E6AD2"),
        isToday &&
          nowHour >= minHour &&
          nowHour <= maxHour &&
          h.line.attrs({
            x1: String(x(nowHour)),
            y1: "0",
            x2: String(x(nowHour)),
            y2: String(innerHeight),
            stroke: "#E5484D",
            "stroke-width": "1",
            "stroke-dasharray": "4 3",
            opacity: "0.6",
          }),
        // The hours along the bottom, with ticks 4 long.
        h.g.attr("transform", `translate(0, ${innerHeight})`).children(
          hourTicks(minHour, maxHour).map((hour) =>
            h.g
              .key(String(hour))
              .children(
                crisp(x(hour), 0, x(hour), 4, AXIS, "1").attr("stroke-linecap", "square"),
                // 0.25em below the tick's end and the font's size.
                label(formatHourTick(hour), { x: x(hour), y: 4 + 10 + 2.5, anchor: "middle" }),
              ),
          ),
          crisp(0.5, 0, innerWidth + 0.5, 0, AXIS, "1"),
        ),
        // The minutes along the left, labels 4 further left and 3 down.
        h.g.children(
          yTicks.map((minutes) =>
            h.g
              .key(String(minutes))
              .children(
                crisp(0, y(minutes), -4, y(minutes), AXIS, "1").attr("stroke-linecap", "square"),
                label(formatMinutesTick(minutes), { x: -8, y: y(minutes) + 3, anchor: "end" }),
              ),
          ),
          crisp(0, innerHeight + 0.5, 0, 0.5, AXIS, "1"),
        ),
      ),
    );
};

const StatRow = <M>(h: Html.H<M>, color: string, label: string, value: string) =>
  h.div.attrs({ role: "group", "aria-label": label }).class("flex items-center gap-2.5").children(
    h.div.class(`h-2.5 w-2.5 shrink-0 rounded-sm ${color}`),
    h.span.class("text-[12px] text-muted-foreground").children(label),
    h.span.class("ml-auto text-[12px] font-medium tabular-nums text-foreground").children(value),
  );

/** Planned, worked on, completed, the day's hours, breaks taken and the time tracked (`CycleStatsPanel`). */
const StatsPanel = (
  h: Html.H<CycleDetailMessage>,
  stat: typeof DayStat.Type,
  targetMinutes: number,
  breakTakenMs: number,
): View.Content<CycleDetailMessage, never> => {
  const donePct = stat.plannedTasks > 0 ? Math.round((stat.completedTasks / stat.plannedTasks) * 100) : 0;
  const capacityPct = targetMinutes === 0 ? null : Math.round((stat.trackedMs / (targetMinutes * 60_000)) * 100);
  const scopeLabel =
    stat.plannedMinutes > 0
      ? `${formatMs(stat.plannedMinutes * 60_000)} (${formatTaskCount(stat.plannedTasks)})`
      : `— (${formatTaskCount(stat.plannedTasks)})`;
  return h.div.class("flex w-[200px] shrink-0 flex-col justify-center gap-3.5 px-5").children(
    StatRow(h, "bg-muted-foreground/40", "Planned", scopeLabel),
    StatRow(h, "bg-amber-400", "Worked on", `${stat.workedTasks}`),
    StatRow(
      h,
      "bg-green-500",
      "Completed",
      stat.completedTasks > 0 && stat.plannedTasks > 0
        ? `${stat.completedTasks} · ${donePct}%`
        : `${stat.completedTasks}`,
    ),
    StatRow(h, "bg-muted-foreground/20", "Hours", targetMinutes === 0 ? "None" : formatHours(targetMinutes)),
    breakTakenMs >= 60_000 &&
      StatRow(h, "bg-sky-300", "Breaks", formatMinutes(Math.floor(breakTakenMs / 1000))),
    h.div.class("flex items-center gap-2.5").children(
      // A day without hours has nothing to fill.
      capacityPct !== null &&
        ProgressRing(h, { value: Math.min(capacityPct, 100), size: 14, strokeWidth: 2, variant: "default" }),
      h.span.class("text-[12px] text-muted-foreground").children("Tracked ", formatMs(stat.trackedMs)),
      capacityPct !== null &&
        h.span.class("ml-auto text-[12px] font-medium tabular-nums text-foreground").children(`${capacityPct}%`),
    ),
  );
};

/** The recent days' average curve, worked out again only when they are read anew, not each tick. */
const averageOf = memoLast((recent: ReadonlyArray<typeof ChartEntry.Type>) => {
  const recentEntries = toPlotEntries(recent);
  return { recentCount: recentEntries.length, avgCurve: computeAverageCurve(recentEntries, localZone) };
});

/** Where the chart goes, for what shows in its place. */
const CHART_SPACE = "h-52 text-[11px]";

const cycleDetailView = CycleDetailDef.view((h, model) => {
  const { stat, today } = h.props;
  const day = stat.day;
  const isToday = day === today;
  const schedules = AsyncResult.getOrElse(h.queries.schedules, () => []);
  // The chart shows the day as the schedule has it; time off, which has no time of day, does not move it.
  const plan = workdayPlanOn(schedules, day);
  const targetMinutes = plan?.targetMinutes ?? 0;
  const chartResult = h.queries.chart;
  const recentResult = h.queries.recent;

  // Breaks are not recorded: they are the gaps between the day's tracked work.
  const chartData = AsyncResult.getOrElse(chartResult, () => null);
  const since = chartData?.running?.runningSinceMs ?? null;
  const work = workSpans(
    chartData?.entries ?? [],
    since !== null && localDayOf(since) === day ? since : null,
    AsyncResult.getOrElse(h.queries.now, () => 0),
    localZone,
  );

  // The running segment counts on the days it covers.
  const runningMs =
    AsyncResult.isSuccess(chartResult) && AsyncResult.isSuccess(h.queries.now)
      ? runningMsOn(chartResult.value.running?.runningSinceMs ?? null, day, h.queries.now.value, localZone)
      : 0;

  const chart = (): View.Content<CycleDetailMessage, never> => {
    if (AsyncResult.isFailure(chartResult) || AsyncResult.isFailure(recentResult)) {
      return Placeholder(h, "The chart could not be loaded.", { error: true, className: CHART_SPACE });
    }
    if (!AsyncResult.isSuccess(chartResult) || !AsyncResult.isSuccess(recentResult) || !AsyncResult.isSuccess(h.queries.now)) {
      return Placeholder(h, "Loading chart...", { className: CHART_SPACE });
    }
    const entries = [
      ...toPlotEntries(chartResult.value.entries),
      ...(isToday ? runningEntry(chartResult.value.running, day, localZone) : []),
    ];
    const { recentCount, avgCurve } = averageOf(recentResult.value);
    if (entries.length === 0 && recentCount === 0) {
      return Placeholder(h, "No time data yet", { className: CHART_SPACE });
    }
    const now = DateTime.makeZonedUnsafe(h.queries.now.value, { timeZone: localZone });
    const nowHour = DateTime.getPart(now, "hour") + DateTime.getPart(now, "minute") / 60;
    const todayCurve = computeCumulativeCurve(entries, isToday, now);
    const earnedCurve = computeEarnedValueCurve(entries, isToday, now);
    const bounds = chartBounds({
      todayCurve,
      earnedCurve,
      avgCurve,
      isToday,
      nowHour,
      planStartHour: plan === null ? DAY_START : Math.floor(plan.startMinutes / 60),
      targetMinutes,
    });
    return h.div
      .class("w-full")
      .onMount(TrackWidth().pipe(Mount.map((width) => CycleDetailMessage.Measured({ width }))))
      .children(
        // Nothing narrower than 10 pixels, and nothing until it is measured.
        model.width !== null &&
          model.width >= 10 &&
          ChartSvg(h, {
            day,
            width: model.width,
            plan,
            todayCurve,
            earnedCurve,
            avgCurve,
            pauses: pauseSpans(entries, isToday, now),
            ...bounds,
            isToday,
            nowHour,
          }),
      );
  };

  return h.div.class("flex items-stretch").children(
    h.div.class("min-w-0 flex-1 p-4").children(chart()),
    h.div.class("border-l border-border"),
    StatsPanel(h, { ...stat, trackedMs: stat.trackedMs + runningMs }, targetMinutes, pausedMs(work)),
  );
});

/**
 * An opened day of the review (`CycleChart` and `CycleStatsPanel`): the
 * chart of the day's tracked time against its hours, the estimates earned,
 * the recent average, the breaks taken and the usual break, beside the
 * day's numbers. Today's line runs to the time now.
 */
const CycleDetailNoDeps = CycleDetailDef.make({
  init: () => ({ width: null }),
  update: {
    Measured: ($, { width }) => $.evolve({ width }),
  },
  view: cycleDetailView,
});

export const CycleDetail = CycleDetailNoDeps.pipe(
  Component.provide([GetDayChart.layer, GetRecentEntries.layer, GetWorkSchedules.layer, GetNow.layer]),
);
