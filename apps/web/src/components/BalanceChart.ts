import * as Mount from "@effect/ui/Mount";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  BALANCE_CHART_HEIGHT as HEIGHT,
  BALANCE_MARGIN as MARGIN,
  balanceChartLabel,
  balanceChartLayout,
  hoverIndex,
  MIN_CHART_WIDTH,
  tooltipPosition,
} from "@/lib/balanceChartMath";
import { formatBalance } from "@/lib/balance";
import { formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { BalanceDay } from "@linday/shared";
import { TrackWidth } from "../ui/trackWidth";

const BalanceChartMessage = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
  EnteredChart: { x: Schema.Number },
  MeasuredChart: { left: Schema.NullOr(Schema.Number), x: Schema.Number },
  MovedPointer: { x: Schema.Number },
  LeftChart: {},
});
export type BalanceChartMessage = typeof BalanceChartMessage.Type;

const BalanceChartDef = Html.component({
  name: "BalanceChart",
  props: Schema.Struct({ days: Schema.Array(BalanceDay), today: Schema.String }),
  model: Schema.Struct({
    /** The chart's width, once measured. */
    width: Schema.NullOr(Schema.Number),
    /** The chart's left edge in the window, measured as the pointer enters it. */
    left: Schema.NullOr(Schema.Number),
    /** The day the pointer is over, by index. */
    hover: Schema.NullOr(Schema.Number),
  }),
  message: BalanceChartMessage,
  restore: (model) => ({ ...model, hover: null }),
});

const ChartSvg = Html.ref("BalanceChartSvg", "svg");

/** Distinct per chart: the clip paths and the hatch are looked up by id. */
const ID = "balance-chart";

const month = (day: string) => DateTime.formatUtc(DateTime.makeUnsafe(`${day}T12:00:00Z`), { locale: "en-US", month: "short" });

const balanceChartView = BalanceChartDef.view((h, model) => {
  const { days, today } = h.props;
  if (days.length < 2) {
    return h.div
      .class("flex h-[170px] items-center justify-center text-[11px] text-muted-foreground")
      .children("The line starts once two days are counted.");
  }
  const width = model.width;
  const wrapper = h.div.onMount(TrackWidth().pipe(Mount.map((width) => BalanceChartMessage.Measured({ width }))));
  // Nothing until the wrapper is measured, and no chart narrower than 80.
  if (width === null || width < MIN_CHART_WIDTH) return wrapper;
  const layout = balanceChartLayout(days, width);
  const { innerWidth, x, y, zero, line, area, ticks, monthStarts, barWidth } = layout;
  const hover = model.hover === null ? null : Math.min(model.hover, days.length - 1);
  const hovered = hover === null ? null : days[hover]!;
  const position = hover === null || hovered === null ? null : tooltipPosition(layout, hover, hovered.balanceMinutes, width);
  const text = (value: string, at: { readonly x: number; readonly y: number; readonly anchor: "middle" | "end" }) =>
    h.svgText
      .attrs({ x: String(at.x), y: String(at.y), "text-anchor": at.anchor, "font-size": "10", fill: "#8A8A8A" })
      .children(value);

  return wrapper.children(
    h.div.class("relative").children(
      h.svg
        .ref(ChartSvg)
        .attrs({ width: String(width), height: String(HEIGHT), role: "img", "aria-label": balanceChartLabel(days) })
        .on("mouseenter", ({ x }) => BalanceChartMessage.EnteredChart({ x }))
        .on("pointermove", ({ x }) => BalanceChartMessage.MovedPointer({ x }))
        .on("mouseleave", BalanceChartMessage.LeftChart())
        .children(
          h.defs.children(
            h.clipPath
              .attr("id", `${ID}-over`)
              .children(h.rect.attrs({ x: "0", y: "0", width: String(width), height: String(zero) })),
            h.clipPath
              .attr("id", `${ID}-short`)
              .children(h.rect.attrs({ x: "0", y: String(zero), width: String(width), height: String(HEIGHT) })),
            h.pattern
              .attrs({
                id: `${ID}-hatch`,
                width: "5",
                height: "5",
                patternUnits: "userSpaceOnUse",
                patternTransform: "rotate(45)",
              })
              .children(h.rect.attrs({ width: "1", height: "5", fill: "rgb(27 27 27 / 0.3)" })),
          ),
          ticks.map((value) =>
            h.g.key(String(value)).children(
              h.line.attrs({
                x1: String(MARGIN.left),
                x2: String(width - MARGIN.right),
                y1: String(y(value)),
                y2: String(y(value)),
                stroke: value === 0 ? "#BDBDBD" : "#F0F0F0",
              }),
              text(formatBalance(value * 60), { x: MARGIN.left - 6, y: y(value) + 3, anchor: "end" }),
            ),
          ),
          days.map(
            (day, index) =>
              day.offMinutes > 0 &&
              h.rect.key(day.day).attrs({
                x: String(x(index) - barWidth / 2),
                y: String(HEIGHT - MARGIN.bottom + 6),
                width: String(barWidth),
                height: "6",
                fill: `url(#${ID}-hatch)`,
              }),
          ),
          monthStarts.map((index) =>
            h.g.key(`month-${index}`).children(text(month(days[index]!.day), { x: x(index), y: HEIGHT - 4, anchor: "middle" })),
          ),
          h.path.attrs({ d: area, fill: "var(--color-over)", "fill-opacity": "0.1", "clip-path": `url(#${ID}-over)` }),
          h.path.attrs({
            d: area,
            fill: "var(--color-short)",
            "fill-opacity": "0.12",
            "clip-path": `url(#${ID}-short)`,
          }),
          h.path.attrs({
            d: line,
            fill: "none",
            stroke: "var(--color-over)",
            "stroke-width": "2",
            "stroke-linejoin": "round",
            "clip-path": `url(#${ID}-over)`,
          }),
          h.path.attrs({
            d: line,
            fill: "none",
            stroke: "var(--color-short)",
            "stroke-width": "2",
            "stroke-linejoin": "round",
            "clip-path": `url(#${ID}-short)`,
          }),
          hover !== null &&
            hovered !== null &&
            h.g.children(
              h.line.attrs({
                x1: String(x(hover)),
                x2: String(x(hover)),
                y1: String(MARGIN.top),
                y2: String(HEIGHT - MARGIN.bottom),
                stroke: "#9A9A9A",
                "stroke-dasharray": "2 2",
              }),
              h.circle.attrs({
                cx: String(x(hover)),
                cy: String(y(hovered.balanceMinutes / 60)),
                r: "4",
                fill: "var(--color-foreground)",
                stroke: "#fff",
                "stroke-width": "2",
              }),
            ),
          h.rect.attrs({
            x: String(MARGIN.left),
            y: "0",
            width: String(innerWidth),
            height: String(HEIGHT),
            fill: "transparent",
          }),
        ),
      hovered !== null &&
        position !== null &&
        h.div
          .class(
            "pointer-events-none absolute z-10 whitespace-nowrap rounded-md border bg-popover px-2 py-1.5 text-[11px] shadow-md",
          )
          .style({ left: `${position.left}px`, top: `${position.top}px` })
          .children(
            h.p.class("font-semibold").children(formatDay(hovered.day, today)),
            h.p
              .class("tabular-nums")
              .children(
                "Balance ",
                h.b.children(formatBalance(hovered.balanceMinutes)),
                ` · that day ${formatBalance(hovered.workedMinutes - hovered.targetMinutes)}`,
                hovered.correctionMinutes !== 0 && ` · correction ${formatBalance(hovered.correctionMinutes)}`,
              ),
            h.p
              .class("tabular-nums text-muted-foreground")
              .children(
                `${formatHours(hovered.workedMinutes)} worked of ${formatHours(hovered.targetMinutes)}`,
                hovered.offMinutes > 0 && ` · ${formatHours(hovered.offMinutes)} off`,
              ),
          ),
    ),
  );
});

/** The day under the pointer at `x` in the window, once the chart's left edge is known. */
const pointed = (
  model: { readonly width: number | null; readonly left: number | null },
  days: ReadonlyArray<BalanceDay>,
  x: number,
): number | null =>
  model.width === null || model.left === null || days.length < 2
    ? null
    : hoverIndex(balanceChartLayout(days, model.width), days.length, x - model.left);

/**
 * The balance at the end of each day as a line (`BalanceChart`), indigo
 * above zero and orange below, with the days that had time off marked under
 * it. Hovering a day shows its balance and what the day added.
 */
export const BalanceChart = BalanceChartDef.make({
  init: () => ({ width: null, left: null, hover: null }),
  update: {
    Measured: ($, { width }) => $.evolve({ width }),
    // The chart moves with the page (the drawer, a scroll): its edge is read each time the pointer comes in.
    EnteredChart: ($, { x }) =>
      $.run(
        HtmlCommand.measure(ChartSvg, (rect) =>
          BalanceChartMessage.MeasuredChart({ left: Option.isSome(rect) ? rect.value.left : null, x }),
        ),
      ),
    MeasuredChart: ($, { left, x }) => {
      const model = { ...$.model, left };
      return $.evolve({ left, hover: pointed(model, $.props.days, x) });
    },
    MovedPointer: ($, { x }) => $.evolve({ hover: pointed($.model, $.props.days, x) }),
    LeftChart: ($) => $.evolve({ hover: null }),
  },
  view: balanceChartView,
});
