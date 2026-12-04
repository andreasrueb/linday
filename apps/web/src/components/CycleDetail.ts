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
  type Box,
  CHART_HEIGHT,
  chartBounds,
  describePlan,
  formatHourTick,
  formatMinutesTick,
  hourTicks,
  MARGIN,
  minuteTicks,
  offHours,
  placeStepLabels,
  READOUT_LINE,
  readoutPlacement,
  RIBBON,
  runningEntry,
  showsRibbonLabel,
  STEP_LABEL,
  stepText,
  toPlotEntries,
} from "@/lib/cycleChartLayout";
import { linearScale } from "@/lib/chartScale";
import {
  type Band,
  type EstimateSeries,
  type EstimateStep,
  type HourSpan,
  type Point,
  type RibbonBlock,
  computeAverageCurve,
  computeEstimateSeries,
  gapBands,
  ribbonBlocks,
} from "@/lib/cycleChartMath";
import { pauseSpans } from "@/lib/cycleChartMath";
import { type ChartEntry, DayStat } from "@/data/Reads";
import { cn } from "@/lib/utils";
import { memoLast } from "@/lib/memo";
import { formatMinutes, formatMs, localDayOf } from "@/lib/format";
import { formatHours, formatTimeOfDay } from "@/lib/schedule";
import { type DaySummary, daySummary, foldRows, rowScaleMs, type TaskResult, taskResults } from "@/lib/dayEstimates";
import { AppRoute } from "../app/routes";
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
/** The time tracked, the time over an estimate and estimated progress (see `index.css`). */
const TRACKED = "var(--color-primary)";
const OVER = "var(--color-over-estimate)";
const ESTIMATED = "var(--color-estimated)";

const CycleDetailMessage = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
  ToggledTasks: {},
});
export type CycleDetailMessage = typeof CycleDetailMessage.Type;

const CycleDetailDef = Html.component({
  name: "CycleDetail",
  props: Schema.Struct({ stat: DayStat, today: Schema.String }),
  model: Schema.Struct({
    /** The chart's width, once measured. */
    width: Schema.NullOr(Schema.Number),
    /** Whether the task rows folded away past the limit show. */
    allTasks: Schema.Boolean,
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

/** Continuous non-vertical runs of `points`, split where a vertical step up occurs. */
const splitAtSteps = (points: ReadonlyArray<Point>): Point[][] => {
  if (points.length === 0) return [];
  const runs: Point[][] = [[points[0]!]];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    if (cur.x === prev.x && cur.y !== prev.y) {
      runs.push([cur]);
    } else {
      runs.at(-1)!.push(cur);
    }
  }
  return runs.filter((r) => r.length > 1);
};

interface ChartData {
  readonly day: string;
  readonly width: number;
  readonly plan: WorkdayPlan | null;
  readonly series: EstimateSeries;
  readonly bands: ReadonlyArray<Band>;
  readonly avgCurve: ReadonlyArray<Point>;
  readonly pauses: ReadonlyArray<HourSpan>;
  readonly ribbon: ReadonlyArray<RibbonBlock>;
  readonly minHour: number;
  readonly maxHour: number;
  readonly maxMinutes: number;
  readonly isToday: boolean;
  readonly nowHour: number;
}

/** Hover and click targets laid over each early-finish jump so hovering names the task and clicking opens it. */
const StepTargets = (
  h: Html.H<CycleDetailMessage>,
  steps: ReadonlyArray<EstimateStep>,
  x: (hour: number) => number,
  y: (minutes: number) => number,
) =>
  steps.map((step) => {
    const { name } = stepText(step);
    const sx = MARGIN.left + x(step.x);
    const top = MARGIN.top + y(step.to) - 4;
    const height = Math.max(12, y(step.from) - y(step.to) + 8);
    return h.a
      .key(`step-hit-${step.taskId}-${step.x}`)
      .attrs({
        href: AppRoute.print(AppRoute.Task({ params: { id: step.taskId } })),
        "aria-label": name,
        title: name,
      })
      .class("absolute block rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-estimated")
      .style({ left: `${sx - 7}px`, top: `${top}px`, width: "14px", height: `${height}px` });
  });

/** The day's chart in plain SVG, with the ribbon of its work laid over the space under the plot. */
const Chart = (h: Html.H<CycleDetailMessage>, data: ChartData) => {
  const innerWidth = data.width - MARGIN.left - MARGIN.right;
  const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = linearScale([data.minHour, data.maxHour], [0, innerWidth]);
  const y = linearScale([0, data.maxMinutes], [innerHeight, 0]);
  return h.div.class("relative").children(
    ChartSvg(h, data),
    StepTargets(h, data.series.steps, x, y),
    Ribbon(h, data.ribbon, (hour) => Math.min(innerWidth, Math.max(0, x(hour))), {
      top: CHART_HEIGHT - MARGIN.bottom + RIBBON.gap,
      left: MARGIN.left,
      width: innerWidth,
    }),
  );
};

/** A block's times on the clock: "13:15 to 13:30". */
const blockTimes = (block: RibbonBlock) =>
  `${formatTimeOfDay(Math.round(block.from * 60))} to ${formatTimeOfDay(Math.round(block.to * 60))}`;

/** What a block says, and its full name for assistive technology and its tooltip. */
const blockText = (block: RibbonBlock): { readonly label: string; readonly name: string } => {
  switch (block.kind) {
    case "break":
      return { label: "Break", name: `Break, ${blockTimes(block)}` };
    case "over":
      return { label: `${block.title} · over`, name: `${block.title}, over estimate, ${blockTimes(block)}` };
    case "none":
      return { label: block.title, name: `${block.title}, no estimate, ${blockTimes(block)}` };
    case "within":
      return { label: block.title, name: `${block.title}, ${blockTimes(block)}` };
  }
};

const BLOCK_TINT: Record<RibbonBlock["kind"], string> = {
  within: "border-primary/35 bg-primary/15",
  over: "border-over-estimate/45 bg-over-estimate/20",
  none: "border-muted-foreground/30 bg-muted-foreground/15",
  // The pauses' blue in the plot above, which runs down into it.
  break: "border-transparent bg-sky-300/30 text-muted-foreground",
};

/**
 * The day's work on the plot's clock, one block per piece of work and per
 * break, so a bend in a line sits straight above the block that made it. A
 * block names its task as far as it fits and opens it.
 */
const Ribbon = (
  h: Html.H<CycleDetailMessage>,
  blocks: ReadonlyArray<RibbonBlock>,
  x: (hour: number) => number,
  at: { readonly top: number; readonly left: number; readonly width: number },
) =>
  h.ul
    .attr("aria-label", "Work through the day")
    .class("absolute")
    .style({ top: `${at.top}px`, left: `${at.left}px`, width: `${at.width}px`, height: `${RIBBON.height}px` })
    .children(
      blocks.map((block) => {
        const left = x(block.from);
        const width = x(block.to) - left;
        const { label, name } = blockText(block);
        const body = cn(
          "block h-full truncate rounded-[3px] border px-1 text-[10.5px] leading-[16px] text-foreground",
          BLOCK_TINT[block.kind],
        );
        const text = showsRibbonLabel(label, width) ? label : "";
        return h.li
          .key(`${block.kind}-${block.from}`)
          .class("absolute inset-y-0")
          .style({ left: `${left}px`, width: `${Math.max(1, width)}px` })
          .children(
            block.taskId === null
              ? h.div.attrs({ role: "img", "aria-label": name, title: name }).class(body).children(text)
              : h.a
                  .attrs({
                    href: AppRoute.print(AppRoute.Task({ params: { id: block.taskId } })),
                    "aria-label": name,
                    title: name,
                  })
                  .class(cn(body, "hover:brightness-95"))
                  .children(text),
          );
      }),
    );

/** The day's chart in plain SVG. */
const ChartSvg = (h: Html.H<CycleDetailMessage>, data: ChartData) => {
  const { width, plan, series, bands, avgCurve, pauses, minHour, maxHour, maxMinutes, isToday, nowHour } = data;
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
  const line = (points: ReadonlyArray<Point>, stroke: string, attrs: Record<string, string> = {}) =>
    h.path.attrs({ d: linePath(points, x, y), fill: "transparent", stroke, ...attrs });
  const dot = (point: Point, fill: string) => h.circle.attrs({ cx: String(x(point.x)), cy: String(y(point.y)), r: "3.5", fill });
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
  const lastTracked = series.tracked.at(-1);
  const lastEstimated = series.estimated.at(-1);
  const lines = { "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" };
  const visibleAvg = avgCurve.filter((p) => p.x >= minHour && p.x <= maxHour);
  const readout =
    lastTracked !== undefined && lastEstimated !== undefined
      ? readoutLayout({
          tracked: lastTracked,
          estimated: lastEstimated,
          x: x(lastTracked.x),
          y,
          innerWidth,
          innerHeight,
        })
      : null;
  const stepTexts = series.steps.map(stepText);
  const blocked: Box[] = [
    ...pauses.map((p) => ({ left: clampX(p.from), top: 0, right: clampX(p.to), bottom: innerHeight })),
    ...(readout === null ? [] : [readout.box]),
  ];
  const stepBoxes = placeStepLabels({
    steps: series.steps.map((s, i) => ({
      x: x(s.x),
      top: y(s.to),
      bottom: y(s.from),
      minutes: s.to - s.from,
      width: stepTexts[i]!.label.length * 6.2,
    })),
    lines: [series.tracked, series.estimated, ...(visibleAvg.length > 1 ? [visibleAvg] : [])].map((pts) =>
      pts.map((p) => ({ x: x(p.x), y: y(p.y) })),
    ),
    blocked,
    innerWidth,
    innerHeight,
  });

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
        // The pauses taken, down to their blocks in the ribbon.
        pauses.map((pause) =>
          h.rect.key(String(pause.from)).attrs({
            x: String(clampX(pause.from)),
            y: "0",
            width: String(Math.max(0, clampX(pause.to) - clampX(pause.from))),
            height: String(innerHeight + RIBBON.gap),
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
        // The average of the last days with time.
        visibleAvg.length > 1 &&
          line(visibleAvg, TRACKED, { "stroke-width": "1.5", "stroke-dasharray": "5 3", "stroke-opacity": "0.5" }),
        // Between the lines: estimates ahead of the time, or the time over them.
        bands.map((band, i) =>
          h.path.key(`${band.kind}-${i}`).attrs({
            d: `${linePath(band.points, x, y)}Z`,
            fill: band.kind === "ahead" ? ESTIMATED : OVER,
            "fill-opacity": "0.12",
            stroke: "none",
          }),
        ),
        // Estimated progress (solid between steps), then the time tracked over it, in the over colour where its task was over.
        series.estimated.length > 1 &&
          splitAtSteps(series.estimated).map((run, i) => line(run, ESTIMATED, lines).key(`est-${i}`)),
        series.tracked.length > 1 && line(series.tracked, TRACKED, lines),
        series.overRuns.map((run, i) => line(run, OVER, lines).key(`over-${i}`)),
        // Early-finish jumps: dashed rise matching the saved-estimate bar below, linked down to the ribbon.
        series.steps.map((step, i) => {
          const sx = x(step.x);
          const yTop = y(step.to);
          const yBot = y(step.from);
          const box = stepBoxes[i] ?? null;
          return h.g.key(`step-${step.taskId}-${step.x}`).children(
            h.line.attrs({
              x1: String(sx),
              y1: String(yBot),
              x2: String(sx),
              y2: String(innerHeight + RIBBON.gap),
              stroke: ESTIMATED,
              "stroke-width": "1",
              "stroke-dasharray": "2.5 2.5",
              opacity: "0.55",
            }),
            h.line.attrs({
              x1: String(sx),
              y1: String(yBot),
              x2: String(sx),
              y2: String(yTop),
              stroke: ESTIMATED,
              "stroke-width": "2",
              "stroke-dasharray": "3 2.5",
              "stroke-linecap": "round",
            }),
            h.circle.attrs({
              cx: String(sx),
              cy: String(yBot),
              r: "3",
              fill: "#FFFFFF",
              stroke: ESTIMATED,
              "stroke-width": "1.75",
            }),
            h.circle.attrs({ cx: String(sx), cy: String(yTop), r: "3.5", fill: ESTIMATED }),
            box !== null &&
              h.svgText
                .attrs({
                  x: String(box.left),
                  y: String(box.top + STEP_LABEL.height - 3),
                  fill: ESTIMATED,
                  "font-size": "11",
                  "font-weight": "500",
                  "font-family": AXIS_FONT,
                  "text-anchor": "start",
                  stroke: "#FFFFFF",
                  "stroke-width": "3",
                  "stroke-linejoin": "round",
                  "paint-order": "stroke",
                })
                .children(stepTexts[i]!.label),
          );
        }),
        lastEstimated !== undefined && dot(lastEstimated, ESTIMATED),
        lastTracked !== undefined && dot(lastTracked, TRACKED),
        isToday &&
          nowHour >= minHour &&
          nowHour <= maxHour &&
          h.line.attrs({
            x1: String(x(nowHour)),
            y1: "0",
            x2: String(x(nowHour)),
            // Through the ribbon, where the running block ends.
            y2: String(innerHeight + RIBBON.gap + RIBBON.height),
            stroke: "#E5484D",
            "stroke-width": "1",
            "stroke-dasharray": "4 3",
            opacity: "0.6",
          }),
        // The plot's floor; the ribbon below it stands in for the hours' ticks.
        crisp(0.5, innerHeight, innerWidth + 0.5, innerHeight, AXIS, "1"),
        // The hours along the bottom, under the ribbon.
        h.g.attr("transform", `translate(0, ${innerHeight + 2 * RIBBON.gap + RIBBON.height})`).children(
          hourTicks(minHour, maxHour).map((hour) =>
            // 0.25em below the ribbon and the font's size.
            h.g.key(String(hour)).children(label(formatHourTick(hour), { x: x(hour), y: 10 + 2.5, anchor: "middle" })),
          ),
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
        readout !== null && Readout(h, readout),
      ),
    );
};

/** Minutes of a line as the rows count them: the nearest whole minute. */
const wholeMinutes = (minutes: number) => Math.round(minutes);

/** Minutes as a duration: "1h 45m". */
const durationOf = (minutes: number) => formatMinutes(minutes * 60);

/** Text, position and bounding box of the readout at the lines' ends. */
const readoutLayout = (at: {
  readonly tracked: Point;
  readonly estimated: Point;
  readonly x: number;
  readonly y: (minutes: number) => number;
  readonly innerWidth: number;
  readonly innerHeight: number;
}) => {
  const tracked = wholeMinutes(at.tracked.y);
  const estimated = wholeMinutes(at.estimated.y);
  const difference = tracked - estimated;
  const texts = {
    tracked: `Tracked ${durationOf(tracked)}`,
    difference: difference === 0 ? "" : `${durationOf(Math.abs(difference))} ${difference > 0 ? "over" : "under"} estimate`,
    estimated: `Estimated ${durationOf(estimated)}`,
  };
  // About the width of the longest line at this size.
  const width = Math.max(...Object.values(texts).map((text) => text.length)) * 6.2;
  const place = readoutPlacement({
    endX: at.x,
    trackedY: at.y(at.tracked.y),
    estimatedY: at.y(at.estimated.y),
    innerWidth: at.innerWidth,
    innerHeight: at.innerHeight,
    width,
  });
  const left = place.anchor === "start" ? place.x : place.x - width;
  const ys = [place.trackedY, place.estimatedY, ...(texts.difference === "" ? [] : [place.differenceY])];
  const box: Box = {
    left,
    top: Math.min(...ys) - READOUT_LINE,
    right: left + width,
    bottom: Math.max(...ys) + 4,
  };
  return { difference, texts, place, box };
};

/**
 * The lines' ends named: the time tracked, estimated progress, and between
 * them how far the time is over or under the estimates.
 */
const Readout = (h: Html.H<CycleDetailMessage>, { difference, texts, place }: ReturnType<typeof readoutLayout>) => {
  const text = (y: number, fill: string, content: string) =>
    h.svgText
      .attrs({
        x: String(place.x),
        y: String(y),
        fill,
        "font-size": "11",
        "font-weight": "500",
        "font-family": AXIS_FONT,
        "text-anchor": place.anchor,
        // A white edge keeps it readable where it crosses a line.
        stroke: "#FFFFFF",
        "stroke-width": "3",
        "stroke-linejoin": "round",
        "paint-order": "stroke",
      })
      .children(content);
  return h.g.children(
    text(place.trackedY, TRACKED, texts.tracked),
    texts.difference !== "" && text(place.differenceY, difference > 0 ? OVER : ESTIMATED, texts.difference),
    text(place.estimatedY, ESTIMATED, texts.estimated),
  );
};

/** What the chart's colours stand for. */
const Legend = (h: Html.H<CycleDetailMessage>, withAverage: boolean) => {
  const item = (swatch: string, label: string) => h.li.class("flex items-center gap-1.5").children(h.span.class(swatch), label);
  return h.ul
    .attr("aria-label", "Legend")
    .class("mb-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[11px] text-muted-foreground")
    .children(
      item("h-0.5 w-3 rounded-full bg-primary", "Tracked"),
      item("h-0.5 w-3 rounded-full bg-over-estimate", "Over estimate"),
      item("h-0.5 w-3 rounded-full bg-estimated", "Estimated progress"),
      withAverage && item("w-3 border-t-[1.5px] border-dashed border-primary/50", "Recent average"),
    );
};

const StatRow = <M>(h: Html.H<M>, color: string, label: string, value: string) =>
  h.div
    .attrs({ role: "group", "aria-label": label })
    .class("flex items-center gap-2.5")
    .children(
      h.div.class(`h-2.5 w-2.5 shrink-0 rounded-sm ${color}`),
      h.span.class("text-[12px] text-muted-foreground").children(label),
      h.span.class("ml-auto text-[12px] font-medium tabular-nums text-foreground").children(value),
    );

/** A count and its time, "1 · 1h 30m", or "None". */
const countAndTime = ({ count, ms }: { readonly count: number; readonly ms: number }) =>
  count === 0 ? "None" : `${count} · ${formatMs(ms)}`;

/** The day against its estimates in one figure: how far over or under, and of what. */
const Headline = (h: Html.H<CycleDetailMessage>, summary: DaySummary) => {
  if (summary.comparedCount === 0) {
    return h.p.class("text-[12px] text-muted-foreground").children("No estimates to compare");
  }
  const difference = summary.comparedTrackedMs - summary.comparedEstimateMs;
  const over = difference >= 60_000;
  const under = difference <= -60_000;
  return h.div
    .attrs({ role: "group", "aria-label": "Against estimates" })
    .children(
      h.p
        .class(cn("text-[18px] font-semibold tabular-nums", over && "text-over-estimate", under && "text-estimated"))
        .children(
          over || under ? formatMs(Math.abs(difference)) : "On estimate",
          (over || under) && h.span.class("ml-1 text-[12px] font-medium").children(over ? "over estimate" : "under estimate"),
        ),
      h.p
        .class("text-[11px] text-muted-foreground")
        .children(`${formatMs(summary.comparedTrackedMs)} tracked on ${formatMs(summary.comparedEstimateMs)} of estimates`),
    );
};

/** The day against its estimates, then under and over, completed, breaks taken and the time tracked against the day's hours. */
const StatsPanel = (
  h: Html.H<CycleDetailMessage>,
  stat: typeof DayStat.Type,
  summary: DaySummary,
  targetMinutes: number,
  breakTakenMs: number,
): View.Content<CycleDetailMessage, never> => {
  const capacityPct = targetMinutes === 0 ? null : Math.round((stat.trackedMs / (targetMinutes * 60_000)) * 100);
  return h.div.class("flex w-[232px] shrink-0 flex-col justify-center gap-3.5 px-5").children(
    Headline(h, summary),
    h.div.class("border-t border-border"),
    StatRow(h, "bg-estimated", "Under estimate", countAndTime(summary.under)),
    StatRow(h, "bg-over-estimate", "Over estimate", countAndTime(summary.over)),
    StatRow(h, "bg-muted-foreground/40", "Completed", `${stat.completedTasks}`),
    breakTakenMs >= 60_000 && StatRow(h, "bg-sky-300", "Breaks", formatMinutes(Math.floor(breakTakenMs / 1000))),
    h.div
      .attrs({ role: "group", "aria-label": "Tracked" })
      .class("flex items-center gap-2.5")
      .children(
        // A day without hours has nothing to fill.
        capacityPct !== null &&
          ProgressRing(h, { value: Math.min(capacityPct, 100), size: 14, strokeWidth: 2, variant: "default" }),
        h.span.class("text-[12px] text-muted-foreground").children("Tracked"),
        h.span
          .class("ml-auto text-[12px] font-medium tabular-nums text-foreground")
          .children(
            targetMinutes === 0 ? formatMs(stat.trackedMs) : `${formatMs(stat.trackedMs)} of ${formatHours(targetMinutes)}`,
          ),
      ),
  );
};

/** A signed difference for a row: "+3h 15m", "−1h 30m". */
const signed = (ms: number) => `${ms > 0 ? "+" : "\u2212"}${formatMs(Math.abs(ms))}`;

/** What a row says after its numbers. */
const differenceOf = (h: Html.H<CycleDetailMessage>, r: TaskResult) => {
  switch (r.outcome) {
    case "over":
      return h.span.class("text-over-estimate").children(signed(r.differenceMs));
    case "under":
      return h.span.class("text-estimated").children(signed(r.differenceMs));
    case "on":
      return h.span.class("text-muted-foreground").children("On estimate");
    case "running":
      return h.span.class("text-primary").children("Running");
    case "none":
      return h.span.class("text-muted-foreground").children("no estimate");
    case "open":
      return null;
  }
};

/** A share of the rows' scale as a CSS width or offset. */
const share = (ms: number, scaleMs: number) => `${(Math.max(0, ms) / scaleMs) * 100}%`;

/** One task's day: its time within the estimate, over it, the part left unused, and a tick at the estimate. */
const TaskRow = (h: Html.H<CycleDetailMessage>, r: TaskResult, scaleMs: number) => {
  const left = r.leftMs;
  const within = left === null ? r.trackedMs : Math.min(r.trackedMs, left);
  const estimate =
    left === null
      ? ""
      : r.estimateMinutes !== null && left < r.estimateMinutes * 60_000
        ? ` / ${formatMs(left)} left`
        : ` / ${formatMs(left)}`;
  return h.li
    .key(r.taskId)
    .attrs({ "aria-label": r.title })
    .class("grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_7.5rem_5.5rem] items-center gap-3 py-1 text-[12px]")
    .children(
      h.a
        .attrs({ href: AppRoute.print(AppRoute.Task({ params: { id: r.taskId } })) })
        .class("truncate text-foreground hover:underline")
        .children(r.title),
      h.div.class("relative h-2.5 rounded-sm bg-muted").children(
        h.div
          .class(cn("absolute inset-y-0 left-0 rounded-l-sm", left === null ? "bg-primary/40" : "bg-primary"))
          .style({ width: share(within, scaleMs) }),
        left !== null &&
          r.trackedMs > left &&
          h.div
            .class("absolute inset-y-0 rounded-r-sm bg-over-estimate")
            .style({ left: share(left, scaleMs), width: share(r.trackedMs - left, scaleMs) }),
        left !== null &&
          r.outcome === "under" &&
          h.div
            .attrs({ "aria-hidden": "true" })
            .class("absolute inset-y-0 rounded-r-sm border border-dashed border-estimated bg-estimated/10")
            .style({ left: share(r.trackedMs, scaleMs), width: share(left - r.trackedMs, scaleMs) }),
        left !== null && h.div.class("absolute -inset-y-1 w-px bg-foreground/70").style({ left: share(left, scaleMs) }),
      ),
      h.span
        .class("tabular-nums text-foreground")
        .children(formatMs(r.trackedMs), h.span.class("text-muted-foreground").children(estimate)),
      h.span.class("text-right font-medium tabular-nums").children(differenceOf(h, r)),
    );
};

/** The hours under the rows: every hour, every two past eight. */
const RowScale = (h: Html.H<CycleDetailMessage>, scaleMs: number) => {
  const hours = scaleMs / 3_600_000;
  const step = hours > 8 ? 2 : 1;
  const ticks = Array.from({ length: Math.floor(hours / step) + 1 }, (_, i) => i * step);
  return h.div
    .attrs({ "aria-hidden": "true" })
    .class("grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_7.5rem_5.5rem] gap-3 text-[10px] text-muted-foreground")
    .children(
      h.span,
      h.div.class("relative h-3").children(
        ticks.map((hour) =>
          h.span
            .key(String(hour))
            .class("absolute -translate-x-1/2 tabular-nums")
            .style({ left: `${(hour / hours) * 100}%` })
            .children(`${hour}h`),
        ),
      ),
    );
};

/** One row per task worked on that day; past the limit the closest to their estimates fold into one line. */
const TaskRows = (h: Html.H<CycleDetailMessage>, results: ReadonlyArray<TaskResult>, allTasks: boolean) => {
  if (results.length === 0) return null;
  const { shown, folded } = foldRows(results);
  const rows = allTasks ? results : shown;
  const scaleMs = rowScaleMs(results);
  return h.div.class("mt-3 border-t border-border pt-3").children(
    h.ul.attr("aria-label", "Tasks").children(rows.map((r) => TaskRow(h, r, scaleMs))),
    folded.length > 0 &&
      h.button
        .attrs({ type: "button", "aria-expanded": allTasks ? "true" : "false" })
        .class("py-1 text-[12px] text-muted-foreground hover:text-foreground")
        .on("click", CycleDetailMessage.ToggledTasks())
        .children(allTasks ? "Show fewer tasks" : `${folded.length} more ${folded.length === 1 ? "task" : "tasks"}`),
    RowScale(h, scaleMs),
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
  const nowMs = AsyncResult.getOrElse(h.queries.now, () => 0);

  // Breaks are not recorded: they are the gaps between the day's tracked work.
  const chartData = AsyncResult.getOrElse(chartResult, () => null);
  const since = chartData?.running?.runningSinceMs ?? null;
  const work = workSpans(chartData?.entries ?? [], since !== null && localDayOf(since) === day ? since : null, nowMs, localZone);

  // The running segment counts on the days it covers.
  const runningMs =
    AsyncResult.isSuccess(chartResult) && AsyncResult.isSuccess(h.queries.now)
      ? runningMsOn(chartResult.value.running?.runningSinceMs ?? null, day, h.queries.now.value, localZone)
      : 0;

  const results =
    chartData === null || !AsyncResult.isSuccess(h.queries.now)
      ? []
      : taskResults({ entries: chartData.entries, running: chartData.running, day, isToday, nowMs, zone: localZone });

  const chart = (): View.Content<CycleDetailMessage, never> => {
    if (AsyncResult.isFailure(chartResult) || AsyncResult.isFailure(recentResult)) {
      return Placeholder(h, "The chart could not be loaded.", { error: true, className: CHART_SPACE });
    }
    if (!AsyncResult.isSuccess(chartResult) || !AsyncResult.isSuccess(recentResult) || !AsyncResult.isSuccess(h.queries.now)) {
      return Placeholder(h, "Loading chart...", { className: CHART_SPACE });
    }
    const entries = [
      ...toPlotEntries(chartResult.value.entries),
      ...(isToday ? runningEntry(chartResult.value.running, day, localZone, chartResult.value.entries) : []),
    ];
    const { recentCount, avgCurve } = averageOf(recentResult.value);
    if (entries.length === 0 && recentCount === 0) {
      return Placeholder(h, "No time data yet", { className: CHART_SPACE });
    }
    const now = DateTime.makeZonedUnsafe(h.queries.now.value, { timeZone: localZone });
    const nowHour = DateTime.getPart(now, "hour") + DateTime.getPart(now, "minute") / 60;
    const series = computeEstimateSeries(entries, isToday, now);
    const bounds = chartBounds({ tracked: series.tracked, estimated: series.estimated, avgCurve, isToday, nowHour, plan });
    return h.div.children(
      Legend(h, avgCurve.length > 1),
      h.div
        .class("w-full")
        .onMount(TrackWidth().pipe(Mount.map((width) => CycleDetailMessage.Measured({ width }))))
        .children(
          // Nothing narrower than 10 pixels, and nothing until it is measured.
          model.width !== null &&
            model.width >= 10 &&
            Chart(h, {
              day,
              width: model.width,
              plan,
              series,
              bands: gapBands(series.tracked, series.estimated),
              avgCurve,
              pauses: pauseSpans(entries, isToday, now),
              ribbon: ribbonBlocks(entries, isToday, now),
              ...bounds,
              isToday,
              nowHour,
            }),
        ),
    );
  };

  return h.div
    .class("flex items-stretch")
    .children(
      h.div.class("min-w-0 flex-1 p-4").children(chart(), TaskRows(h, results, model.allTasks)),
      h.div.class("border-l border-border"),
      StatsPanel(h, { ...stat, trackedMs: stat.trackedMs + runningMs }, daySummary(results), targetMinutes, pausedMs(work)),
    );
});

/**
 * An opened day of the review: the chart of the day's tracked time against
 * its estimated progress (how much of each task's estimate the day used),
 * its hours, the recent average, the breaks taken and the usual break; one
 * row per task against its estimate; beside them the day's figures. Today's
 * lines run to the time now.
 */
const CycleDetailNoDeps = CycleDetailDef.make({
  init: () => ({ width: null, allTasks: false }),
  update: {
    Measured: ($, { width }) => $.evolve({ width }),
    ToggledTasks: ($) => $.evolve({ allTasks: !$.model.allTasks }),
  },
  view: cycleDetailView,
});

export { CycleDetailNoDeps };

export const CycleDetail = CycleDetailNoDeps.pipe(
  Component.provide([GetDayChart.layer, GetRecentEntries.layer, GetWorkSchedules.layer, GetNow.layer]),
);
