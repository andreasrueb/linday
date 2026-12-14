import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Router from "effect/ui/Router";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Command as LindayCommand } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { DayChart } from "@/data/Reads";
import {
  applySeamPreview,
  axisHourTicks,
  breakWindowAtSeam,
  buildTimeline,
  commandForInsertBreakAtSeam,
  commandForRemoveBreak,
  commandForSeamMove,
  commandForSplitWork,
  commandsForStitchSmallBreaks,
  snapMs,
  splitWindowInWork,
  type TimelineBreak,
  type TimelineWork,
  workItemsOf,
} from "@/lib/dayTimeline";
import { formatClock, formatMs } from "@/lib/format";
import { refusalText } from "@/lib/refusals";
import { EVERY_MINUTE, elapsedSince } from "@/lib/tick";
import { localTimeToMs } from "@/lib/time";
import { cn } from "@/lib/utils";
import { GetNow } from "../app/clock";
import { AppRoute } from "../app/routes";
import { GetLinearKeys } from "../io/linear";
import { GetDayChart, RunCommand, RunCommands } from "../io/tasks";
import { Icon } from "../ui/Icon";
import { ArrowUpRight, Coffee } from "../ui/icons";
import { Placeholder } from "../ui/Placeholder";
import { TrackWidth } from "../ui/trackWidth";

const localZone = DateTime.zoneMakeLocal();
const FIVE_MIN_MS = 5 * 60_000;
const ONE_MIN_MS = 60_000;

const Drag = Schema.Struct({
  seamKey: Schema.String,
  originX: Schema.Number,
  originMs: Schema.Number,
  previewMs: Schema.Number,
});

const EditingTime = Schema.Struct({
  seamKey: Schema.String,
  value: Schema.String,
});

const SelectedBlock = Schema.Struct({
  id: Schema.String,
  /** Clock timestamp where the user clicked inside the block (used for split). */
  atMs: Schema.Number,
  /** Horizontal percent (0..100) for positioning the action popover below the ribbon. */
  pct: Schema.Number,
});

const StitchThreshold = Schema.Literals([1, 2, 5]);
const STITCH_THRESHOLDS: ReadonlyArray<typeof StitchThreshold.Type> = [1, 2, 5];

export const DayRibbonMessage = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
  StartedDrag: { seamKey: Schema.String, originX: Schema.Number, originMs: Schema.Number },
  MovedDrag: { x: Schema.Number, shift: Schema.Boolean },
  EndedDrag: {},
  CancelledDrag: {},
  ClickedTimePill: { seamKey: Schema.String, value: Schema.String },
  ChangedTimeInput: { value: Schema.String },
  CommittedTimeInput: {},
  CancelledTimeInput: {},
  ClickedInsertBreak: { seamKey: Schema.String },
  ClickedBlock: { id: Schema.String, atMs: Schema.Number, pct: Schema.Number },
  DismissedBlockMenu: {},
  ClickedAction: { command: LindayCommand },
  ClickedStitchAll: { commands: Schema.Array(LindayCommand) },
  ChangedStitchThreshold: { minutes: StitchThreshold },
  HoveredStitchAll: { active: Schema.Boolean },
  ClickedOpenTask: { taskId: Schema.String },
  SucceededWrite: {},
  FailedWrite: { reason: Schema.String },
});
export type DayRibbonMessage = typeof DayRibbonMessage.Type;

export const DayRibbonEvents = UiSchema.TaggedEnum({
  /** Emitted when the user navigates to a task so enclosing popovers/dialogs can close. */
  NavigatedTask: {},
});

const DayRibbonDef = Html.component({
  name: "DayRibbon",
  props: Schema.Struct({
    day: Schema.String,
    today: Schema.String,
    /** When true, also renders the synchronized list of entries & breaks below the ribbon. */
    showList: Schema.Boolean,
  }),
  model: Schema.Struct({
    width: Schema.NullOr(Schema.Number),
    drag: Schema.NullOr(Drag),
    editingTime: Schema.NullOr(EditingTime),
    selectedBlock: Schema.NullOr(SelectedBlock),
    stitchThresholdMin: StitchThreshold,
    hoveringStitchAll: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: DayRibbonMessage,
  events: DayRibbonEvents,
  queries: {
    chart: { query: GetDayChart, args: ({ props }) => ({ day: props.day }) },
    keys: { query: GetLinearKeys, args: () => ({}) },
    now: {
      query: GetNow,
      args: ({ props, queries }) => {
        if (props.day !== props.today) return EVERY_MINUTE;
        const since = AsyncResult.getOrElse(queries.chart, () => null)?.running?.runningSinceMs;
        return since === undefined ? EVERY_MINUTE : elapsedSince(since);
      },
    },
  },
  restore: (model) => ({
    ...model,
    drag: null,
    editingTime: null,
    selectedBlock: null,
    hoveringStitchAll: false,
    error: null,
  }),
});

const NO_KEYS: ReadonlyMap<string, string> = new Map();

/** Distinct subtle tints cycling per taskId so adjacent tasks are visually clear. */
const TASK_TINTS = [
  "border-primary/40 bg-primary/15",
  "border-amber-500/45 bg-amber-500/15",
  "border-emerald-600/40 bg-emerald-600/15",
  "border-violet-500/40 bg-violet-500/15",
] as const;

const DOT_TINTS = ["bg-primary", "bg-amber-500", "bg-emerald-600", "bg-violet-500"] as const;

const taskColorIndex = (taskId: string, order: ReadonlyArray<string>): number => {
  const idx = order.indexOf(taskId);
  return (idx === -1 ? 0 : idx) % TASK_TINTS.length;
};

const runWrite = (command: LindayCommand) =>
  RunCommand.make({ command }).pipe(
    Command.match({
      onSuccess: () => DayRibbonMessage.SucceededWrite(),
      onFailure: (rejected) => DayRibbonMessage.FailedWrite({ reason: rejected.reason._tag }),
    }),
  );

const runWriteAll = (commands: ReadonlyArray<LindayCommand>) =>
  RunCommands.make({ commands }).pipe(
    Command.match({
      onSuccess: () => DayRibbonMessage.SucceededWrite(),
      onFailure: (rejected) => DayRibbonMessage.FailedWrite({ reason: rejected.reason._tag }),
    }),
  );

const labelOf = (work: TimelineWork, keys: ReadonlyMap<string, string>) => keys.get(work.taskId) ?? work.title;

const computeTimeline = (
  props: { readonly day: string; readonly today: string },
  queries: {
    readonly chart: AsyncResult.AsyncResult<DayChart, never>;
    readonly now: AsyncResult.AsyncResult<number, never>;
  },
  drag: typeof Drag.Type | null,
) => {
  const chart = AsyncResult.getOrElse(queries.chart, () => null);
  const nowMs = AsyncResult.getOrElse(queries.now, () => 0);
  if (chart === null) return null;
  const isToday = props.day === props.today;
  const baseItems = workItemsOf(chart, props.day, isToday, nowMs, localZone);
  const base = buildTimeline(baseItems, props.day, isToday, nowMs, localZone);
  if (drag === null) return { base, view: base };
  const activeSeam = base.seams.find((s) => s.key === drag.seamKey);
  if (activeSeam === undefined) return { base, view: base };
  const previewItems = applySeamPreview(baseItems, activeSeam, drag.previewMs);
  return { base, view: buildTimeline(previewItems, props.day, isToday, nowMs, localZone) };
};

const BlockMenu = (
  h: Html.H<DayRibbonMessage>,
  options: {
    readonly segment: TimelineWork | TimelineBreak;
    readonly atMs: number;
    readonly pct: number;
    readonly keys: ReadonlyMap<string, string>;
  },
) => {
  const { segment, atMs, pct, keys } = options;
  // Clamp left position so the 224px menu stays inside the ribbon container.
  const clampedPct = Math.max(4, Math.min(62, pct - 14));
  const itemClass =
    "flex w-full items-center justify-between gap-3 rounded px-2 py-1.5 text-left text-[12px] text-foreground hover:bg-accent";

  if (segment.kind === "break") {
    const prevName = labelOf(segment.prev, keys);
    const nextName = labelOf(segment.next, keys);
    const sameTask = segment.prev.taskId === segment.next.taskId;
    const midMs = Math.round((segment.startMs + segment.endMs) / 2 / ONE_MIN_MS) * ONE_MIN_MS;
    const cmdNext = commandForRemoveBreak(segment, "next");
    const cmdPrev = commandForRemoveBreak(segment, "prev");
    const cmdMid = commandForRemoveBreak(segment, "middle");
    return h.div
      .class("absolute top-full z-30 mt-2 w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg")
      .style({ left: `${clampedPct}%` })
      .children(
        h.div
          .class("px-2 py-1 font-mono text-[10.5px] text-muted-foreground")
          .children(
            `Break · ${formatClock(segment.startMs)}–${formatClock(segment.endMs)} (${formatMs(segment.endMs - segment.startMs)})`,
          ),
        h.div.class("my-1 h-px bg-border"),
        sameTask
          ? cmdNext !== null &&
              h.button
                .attr("type", "button")
                .class(itemClass)
                .on("click", DayRibbonMessage.ClickedAction({ command: cmdNext }))
                .children(
                  h.span(`Remove & stitch ${prevName}`),
                  h.span
                    .class("font-mono text-[10.5px] text-muted-foreground")
                    .children(`${formatClock(segment.prev.startMs)}–${formatClock(segment.next.endMs)}`),
                )
          : [
              cmdNext !== null &&
                h.button
                  .attr("type", "button")
                  .class(itemClass)
                  .on("click", DayRibbonMessage.ClickedAction({ command: cmdNext }))
                  .children(
                    h.span(`Remove → start ${nextName} earlier`),
                    h.span.class("font-mono text-[10.5px] text-muted-foreground").children(formatClock(segment.startMs)),
                  ),
              cmdPrev !== null &&
                h.button
                  .attr("type", "button")
                  .class(itemClass)
                  .on("click", DayRibbonMessage.ClickedAction({ command: cmdPrev }))
                  .children(
                    h.span(`Remove ← extend ${prevName}`),
                    h.span.class("font-mono text-[10.5px] text-muted-foreground").children(formatClock(segment.endMs)),
                  ),
              cmdMid !== null &&
                h.button
                  .attr("type", "button")
                  .class(itemClass)
                  .on("click", DayRibbonMessage.ClickedAction({ command: cmdMid }))
                  .children(
                    h.span("Remove ↔ meet in middle"),
                    h.span.class("font-mono text-[10.5px] text-muted-foreground").children(formatClock(midMs)),
                  ),
            ],
      );
  }

  const name = labelOf(segment, keys);
  const splitWin = splitWindowInWork(segment, atMs);
  const splitCmd = commandForSplitWork(segment, atMs);

  return h.div
    .class("absolute top-full z-30 mt-2 w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg")
    .style({ left: `${clampedPct}%` })
    .children(
      h.div
        .class("truncate px-2 py-1 font-mono text-[10.5px] text-muted-foreground")
        .children(`${name} · ${formatClock(segment.startMs)}–${segment.kind === "running" ? "Now" : formatClock(segment.endMs)}`),
      h.div.class("my-1 h-px bg-border"),
      splitCmd !== null &&
        splitWin !== null &&
        h.button
          .attr("type", "button")
          .class(itemClass)
          .on("click", DayRibbonMessage.ClickedAction({ command: splitCmd }))
          .children(
            h.span
              .class("inline-flex items-center gap-1.5")
              .children(Icon(h, Coffee, "size-3 text-sky-600"), "Split & add 15m break"),
            h.span
              .class("font-mono text-[10.5px] text-muted-foreground")
              .children(`${formatClock(splitWin.startMs)}–${formatClock(splitWin.endMs)}`),
          ),
      h.button
        .attr("type", "button")
        .class(itemClass)
        .on("click", DayRibbonMessage.ClickedOpenTask({ taskId: segment.taskId }))
        .children(h.span.class("truncate").children(`Open ${name}`), Icon(h, ArrowUpRight, "size-3 text-muted-foreground")),
    );
};

const dayRibbonView = DayRibbonDef.view((h, model) => {
  if (AsyncResult.isInitial(h.queries.chart)) return Placeholder(h, "Loading timeline...", { className: "h-24 text-[12px]" });
  if (AsyncResult.isFailure(h.queries.chart)) {
    return Placeholder(h, "Timeline could not be loaded.", { error: true, className: "h-24 text-[12px]" });
  }
  const computed = computeTimeline(h.props, h.queries, model.drag);
  if (computed === null || computed.view.items.length === 0) {
    return Placeholder(h, "No tracked time on this day yet.", { className: "h-24 text-[12px]" });
  }

  const { view } = computed;
  const keys = AsyncResult.getOrElse(h.queries.keys, () => NO_KEYS);
  const taskOrder = [...new Set(view.items.map((item) => item.taskId))];
  const spanMs = Math.max(1, view.windowEndMs - view.windowStartMs);
  const pctOf = (ms: number) => ((ms - view.windowStartMs) / spanMs) * 100;
  const ticks = axisHourTicks(view.windowStartMs, view.windowEndMs);

  const selectedSeg = model.selectedBlock === null ? null : (view.segments.find((s) => s.id === model.selectedBlock!.id) ?? null);

  return h.div.class("select-none").children(
    // Summary line
    h.div
      .class("mb-1 flex items-center justify-between text-[11px] text-muted-foreground")
      .children(
        h.span
          .class("tabular-nums")
          .children(formatMs(view.trackedMs), " tracked", view.breakMs >= ONE_MIN_MS && ` · ${formatMs(view.breakMs)} break`),
        h.span.class("text-[10.5px]").children("Drag seams · Click time to edit · Click block for breaks"),
      ),
    // Ribbon + seams + popover
    h.div
      .class("relative pt-7")
      .onMount(TrackWidth().pipe(Mount.map((width) => DayRibbonMessage.Measured({ width }))))
      .children(
        h.div.class("relative h-9 rounded-md border border-border bg-muted").children(
          // Blocks
          view.segments.map((seg) => {
            const leftPct = Math.max(0, pctOf(seg.startMs));
            const widthPct = Math.max(0.5, pctOf(seg.endMs) - leftPct);
            const pxWidth = model.width === null ? 0 : (widthPct / 100) * model.width;
            const isSelected = model.selectedBlock?.id === seg.id;
            const dur = seg.endMs - seg.startMs;

            if (seg.kind === "break") {
              return h.button
                .key(seg.id)
                .attr("type", "button")
                .attr("aria-label", `Break ${formatClock(seg.startMs)} to ${formatClock(seg.endMs)}`)
                .class(
                  cn(
                    "absolute inset-y-0.5 flex cursor-pointer items-center justify-between overflow-hidden rounded border border-dashed border-sky-400/70 bg-sky-300/25 px-1.5 text-[11px] text-foreground transition-colors hover:border-solid hover:border-sky-500",
                    isSelected && "border-solid border-sky-500 ring-2 ring-sky-500/25",
                  ),
                )
                .style({ left: `${leftPct}%`, width: `${widthPct}%` })
                .on("click", () =>
                  DayRibbonMessage.ClickedBlock({
                    id: seg.id,
                    atMs: Math.round((seg.startMs + seg.endMs) / 2),
                    pct: leftPct + widthPct / 2,
                  }),
                )
                .children(
                  pxWidth >= 42 && h.span.class("truncate text-muted-foreground").children("Break"),
                  pxWidth >= 78 && h.span.class("shrink-0 font-mono text-[10px] text-muted-foreground").children(formatMs(dur)),
                );
            }

            const name = labelOf(seg, keys);
            const colorIdx = taskColorIndex(seg.taskId, taskOrder);
            return h.button
              .key(seg.id)
              .attr("type", "button")
              .attr(
                "aria-label",
                `${name}, ${formatClock(seg.startMs)} to ${seg.kind === "running" ? "Running" : formatClock(seg.endMs)}`,
              )
              .class(
                cn(
                  "absolute inset-y-0.5 flex cursor-pointer items-center justify-between gap-1 overflow-hidden rounded border px-1.5 text-[11px] font-medium text-foreground transition-[filter] hover:brightness-95",
                  TASK_TINTS[colorIdx],
                  isSelected && "ring-2 ring-primary/30",
                ),
              )
              .style({ left: `${leftPct}%`, width: `${widthPct}%` })
              .on("click", () =>
                DayRibbonMessage.ClickedBlock({
                  id: seg.id,
                  atMs: Math.round((seg.startMs + seg.endMs) / 2),
                  pct: leftPct + widthPct / 2,
                }),
              )
              .children(
                pxWidth >= 34 && h.span.class("truncate").children(name),
                pxWidth >= 82 && h.span.class("shrink-0 font-mono text-[10px] opacity-75").children(formatMs(dur)),
              );
          }),

          // Seams
          view.seams.map((seam) => {
            const leftPct = Math.max(0, Math.min(100, pctOf(seam.atMs)));
            const isDragging = model.drag?.seamKey === seam.key;
            const isEditing = model.editingTime?.seamKey === seam.key;
            const canBreak = seam.kind === "shared" && breakWindowAtSeam(seam) !== null;

            // Nudge tight break edge pills outward so adjacent timestamps don't overlap.
            let headAlign = "-translate-x-1/2";
            if (seam.kind === "breakStart" && seam.next.startMs - seam.atMs <= 30 * ONE_MIN_MS) {
              headAlign = "-translate-x-[92%]";
            } else if (seam.kind === "breakEnd" && seam.atMs - seam.prev.endMs <= 30 * ONE_MIN_MS) {
              headAlign = "-translate-x-[8%]";
            } else if (seam.kind === "firstStart" && leftPct < 8) {
              headAlign = "-translate-x-[10%]";
            } else if (seam.kind === "lastEnd" && leftPct > 92) {
              headAlign = "-translate-x-[90%]";
            }

            return h.div
              .key(seam.key)
              .class("absolute -inset-y-1 z-10 w-0")
              .style({ left: `${leftPct}%` })
              .children(
                // Editable time pill + optional circular coffee break button (sibling of drag handle)
                h.div
                  .class(cn("absolute -top-6 left-0 flex items-center gap-0.5 whitespace-nowrap cursor-default", headAlign))
                  .children(
                    isEditing
                      ? h.input
                          .attrs({ type: "text", "aria-label": "Edit seam time", placeholder: "HH:mm" })
                          .class(
                            "h-[18px] w-12 rounded border border-primary bg-card px-1 text-center font-mono text-[10px] font-semibold text-foreground outline-none ring-2 ring-primary/25",
                          )
                          .value(model.editingTime!.value)
                          .on("input", ({ value }) => DayRibbonMessage.ChangedTimeInput({ value }))
                          .on("keydown", ({ key }) =>
                            key === "Enter"
                              ? DayRibbonMessage.CommittedTimeInput()
                              : key === "Escape"
                                ? DayRibbonMessage.CancelledTimeInput()
                                : undefined,
                          )
                          .on("blur", DayRibbonMessage.CommittedTimeInput())
                      : h.button
                          .attr("type", "button")
                          .attr("title", "Click to edit time")
                          .class(
                            cn(
                              "h-[18px] cursor-text rounded border border-border bg-card px-1.5 font-mono text-[10px] font-semibold leading-none text-foreground shadow-xs hover:border-primary",
                              isDragging && "border-primary bg-primary text-primary-foreground",
                            ),
                          )
                          .on("click", () =>
                            DayRibbonMessage.ClickedTimePill({ seamKey: seam.key, value: formatClock(seam.atMs) }),
                          )
                          .children(formatClock(seam.atMs)),
                    canBreak &&
                      !isEditing &&
                      h.button
                        .attr("type", "button")
                        .attrs({ "aria-label": "Add 15m break", title: "Add 15m break" })
                        .class(
                          "flex size-[18px] cursor-pointer items-center justify-center rounded-full border border-sky-400/70 bg-sky-300/25 text-foreground shadow-xs transition-transform hover:scale-110 hover:border-sky-500 hover:bg-sky-500 hover:text-white",
                        )
                        .on("click", () => DayRibbonMessage.ClickedInsertBreak({ seamKey: seam.key }))
                        .children(Icon(h, Coffee, "size-2.5")),
                  ),
                // Vertical drag handle (captures pointer independently of the time pill above)
                h.div
                  .class(
                    "group absolute inset-y-0 left-0 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none",
                  )
                  .on(
                    "pointerdown",
                    ({ x }) => DayRibbonMessage.StartedDrag({ seamKey: seam.key, originX: x, originMs: seam.atMs }),
                    { capturePointer: true, preventDefault: true },
                  )
                  .on("pointermove", ({ x, shift }) =>
                    model.drag !== null ? DayRibbonMessage.MovedDrag({ x, shift }) : undefined,
                  )
                  .on("pointerup", () => (model.drag !== null ? DayRibbonMessage.EndedDrag() : undefined))
                  .on("pointercancel", () => (model.drag !== null ? DayRibbonMessage.CancelledDrag() : undefined))
                  .children(
                    h.div.class(
                      cn(
                        "h-full w-[2.5px] rounded-full bg-primary/70 transition-all group-hover:w-[3.5px] group-hover:bg-primary",
                        isDragging && "w-[3.5px] bg-primary ring-2 ring-primary/25",
                      ),
                    ),
                  ),
              );
          }),
        ),

        // Hour axis
        h.div.class("relative mt-1.5 h-3.5 text-[10px] font-mono tabular-nums text-muted-foreground").children(
          ticks.map((tickMs, idx) => {
            const leftPct = pctOf(tickMs);
            const align = idx === 0 ? "" : idx === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2";
            return h.span
              .key(String(tickMs))
              .class(cn("absolute", align))
              .style({ left: `${leftPct}%` })
              .children(formatClock(tickMs));
          }),
        ),

        // Click-away backdrop + clicked block action popover
        selectedSeg !== null && h.div.class("fixed inset-0 z-20").on("click", DayRibbonMessage.DismissedBlockMenu()),
        selectedSeg !== null &&
          model.selectedBlock !== null &&
          BlockMenu(h, {
            segment: selectedSeg,
            atMs: model.selectedBlock.atMs,
            pct: model.selectedBlock.pct,
            keys,
          }),
      ),

    // Refusal error
    model.error !== null && h.p.attr("role", "alert").class("mt-2 text-[11.5px] text-destructive").children(model.error),

    // Synchronized segment list + small-gap stitching bar (shown in Detail Dialog)
    h.props.showList &&
      (() => {
        const thresholdMs = model.stitchThresholdMin * ONE_MIN_MS;
        const batchCommands = commandsForStitchSmallBreaks(view.segments, thresholdMs);
        const hasAnyBreaks = view.segments.some((s) => s.kind === "break");
        return h.div.class("mt-4 border-t border-border pt-3").children(
          hasAnyBreaks &&
            batchCommands.length > 0 &&
            h.div
              .class(
                "mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/10 px-2.5 py-1.5 text-[11.5px]",
              )
              .children(
                h.div.class("flex items-center gap-2").children(
                  h.span
                    .class("font-medium text-foreground")
                    .children(`${batchCommands.length} small ${batchCommands.length === 1 ? "gap" : "gaps"}`),
                  h.div.class("inline-flex rounded border border-border bg-secondary p-0.5").children(
                    STITCH_THRESHOLDS.map((mins) =>
                      h.button
                        .key(String(mins))
                        .attr("type", "button")
                        .class(
                          cn(
                            "rounded px-1.5 py-0.5 font-mono text-[10px]",
                            model.stitchThresholdMin === mins
                              ? "bg-card font-semibold text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          ),
                        )
                        .on("click", DayRibbonMessage.ChangedStitchThreshold({ minutes: mins }))
                        .children(`≤${mins}m`),
                    ),
                  ),
                ),
                h.button
                  .attr("type", "button")
                  .class(
                    "rounded bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground transition-[filter] hover:brightness-105",
                  )
                  .on("pointerenter", DayRibbonMessage.HoveredStitchAll({ active: true }))
                  .on("pointerleave", DayRibbonMessage.HoveredStitchAll({ active: false }))
                  .on("click", DayRibbonMessage.ClickedStitchAll({ commands: batchCommands }))
                  .children(`Stitch all ${batchCommands.length}`),
              ),
          h.div.class("flex max-h-[50vh] flex-col gap-1 overflow-y-auto pr-0.5").children(
            view.segments.map((seg) => {
              if (seg.kind === "break") {
                const gap = seg.endMs - seg.startMs;
                const isTiny = gap <= thresholdMs;
                const sameTask = seg.prev.taskId === seg.next.taskId;
                const prevName = labelOf(seg.prev, keys);
                const stitchCmd = commandForRemoveBreak(seg, "next");
                const highlighted = isTiny && model.hoveringStitchAll;
                return h.div
                  .key(seg.id)
                  .class(
                    cn(
                      "group flex items-center gap-2 rounded-md border border-dashed px-2.5 transition-colors",
                      isTiny
                        ? "border-amber-500/45 bg-amber-500/10 py-1 text-[11px]"
                        : "border-sky-400/60 bg-sky-300/15 py-1.5 text-[12px]",
                      highlighted && "border-solid border-primary bg-primary/15",
                    ),
                  )
                  .children(
                    h.span.class(cn("size-2 shrink-0 rounded-full", isTiny ? "bg-amber-500" : "bg-sky-400")),
                    h.span.class("min-w-0 flex-1 text-muted-foreground").children(isTiny ? "Small gap" : "Break"),
                    stitchCmd !== null &&
                      h.button
                        .attr("type", "button")
                        .class(
                          cn(
                            "shrink-0 rounded border px-2 py-0.5 text-[10.5px] font-medium transition-colors",
                            isTiny
                              ? "border-primary/45 bg-card text-primary hover:border-primary hover:bg-primary hover:text-primary-foreground"
                              : "border-border bg-card/80 text-muted-foreground opacity-75 hover:border-primary hover:text-foreground group-hover:opacity-100",
                          ),
                        )
                        .on("click", DayRibbonMessage.ClickedAction({ command: stitchCmd }))
                        .children(sameTask ? `Stitch ${prevName}` : "Close gap"),
                    h.span
                      .class("font-mono text-[11px] tabular-nums text-foreground")
                      .children(`${formatClock(seg.startMs)} – ${formatClock(seg.endMs)}`),
                    h.span
                      .class("w-12 text-right font-mono text-[11px] tabular-nums text-muted-foreground")
                      .children(formatMs(gap)),
                  );
              }
              const colorIdx = taskColorIndex(seg.taskId, taskOrder);
              const issueKey = keys.get(seg.taskId);
              return h.div
                .key(seg.id)
                .class("flex items-center gap-2 rounded-md bg-secondary/60 px-2.5 py-1.5 text-[12px]")
                .children(
                  h.span.class(cn("size-2 shrink-0 rounded-full", DOT_TINTS[colorIdx])),
                  issueKey !== undefined && h.span.class("font-mono text-[11px] text-muted-foreground").children(issueKey),
                  h.span.class("min-w-0 flex-1 truncate font-medium text-foreground").children(seg.title),
                  seg.kind === "running" && h.span.class("text-[10.5px] font-medium text-amber-600").children("Running"),
                  h.span
                    .class("font-mono text-[11px] tabular-nums text-foreground")
                    .children(`${formatClock(seg.startMs)} – ${seg.kind === "running" ? "Now" : formatClock(seg.endMs)}`),
                  h.span
                    .class("w-12 text-right font-mono text-[11px] tabular-nums text-muted-foreground")
                    .children(formatMs(seg.endMs - seg.startMs)),
                );
            }),
          ),
        );
      })(),
  );
});

export const DayRibbonNoDeps = DayRibbonDef.make({
  init: () => ({
    width: null,
    drag: null,
    editingTime: null,
    selectedBlock: null,
    stitchThresholdMin: 2,
    hoveringStitchAll: false,
    error: null,
  }),
  update: {
    Measured: ($, { width }) => $.evolve({ width }),
    StartedDrag: ($, { seamKey, originX, originMs }) =>
      $.evolve({
        drag: { seamKey, originX, originMs, previewMs: originMs },
        editingTime: null,
        selectedBlock: null,
        error: null,
      }),
    MovedDrag: ($, { x, shift }) => {
      const { drag, width } = $.model;
      if (drag === null || width === null || width <= 0) return $.model;
      const computed = computeTimeline($.props, $.queries, null);
      if (computed === null) return $.model;
      const seam = computed.base.seams.find((s) => s.key === drag.seamKey);
      if (seam === undefined) return $.model;
      const spanMs = Math.max(1, computed.base.windowEndMs - computed.base.windowStartMs);
      const rawMs = drag.originMs + ((x - drag.originX) / width) * spanMs;
      const previewMs = snapMs(rawMs, shift ? ONE_MIN_MS : FIVE_MIN_MS, seam.minMs, seam.maxMs);
      return $.evolve({ drag: { ...drag, previewMs } });
    },
    EndedDrag: ($) => {
      const { drag } = $.model;
      if (drag === null) return $.model;
      const computed = computeTimeline($.props, $.queries, null);
      const seam = computed?.base.seams.find((s) => s.key === drag.seamKey);
      const cleared = $.evolve({ drag: null });
      if (seam === undefined) return cleared;
      const cmd = commandForSeamMove(seam, drag.previewMs);
      return cmd === null ? cleared : cleared.run(runWrite(cmd));
    },
    CancelledDrag: ($) => $.evolve({ drag: null }),
    ClickedTimePill: ($, { seamKey, value }) => $.evolve({ editingTime: { seamKey, value }, selectedBlock: null, error: null }),
    ChangedTimeInput: ($, { value }) =>
      $.model.editingTime === null ? $.model : $.evolve({ editingTime: { ...$.model.editingTime, value } }),
    CommittedTimeInput: ($) => {
      const editing = $.model.editingTime;
      if (editing === null) return $.model;
      const computed = computeTimeline($.props, $.queries, null);
      const seam = computed?.base.seams.find((s) => s.key === editing.seamKey);
      const cleared = $.evolve({ editingTime: null });
      if (seam === undefined) return cleared;
      const parsedMs = localTimeToMs($.props.day, editing.value, localZone);
      if (parsedMs === null) return cleared.evolve({ error: "Enter time as HH:mm." });
      const cmd = commandForSeamMove(seam, parsedMs);
      return cmd === null ? cleared : cleared.run(runWrite(cmd));
    },
    CancelledTimeInput: ($) => $.evolve({ editingTime: null, error: null }),
    ClickedInsertBreak: ($, { seamKey }) => {
      const computed = computeTimeline($.props, $.queries, null);
      const seam = computed?.base.seams.find((s) => s.key === seamKey);
      if (seam === undefined || seam.kind !== "shared") return $.model;
      const cmd = commandForInsertBreakAtSeam(seam);
      return cmd === null ? $.model : $.evolve({ error: null, selectedBlock: null }).run(runWrite(cmd));
    },
    ClickedBlock: ($, { id, atMs, pct }) =>
      $.evolve({
        selectedBlock: (cur) => (cur?.id === id ? null : { id, atMs, pct }),
        editingTime: null,
        error: null,
      }),
    DismissedBlockMenu: ($) => $.evolve({ selectedBlock: null }),
    ClickedAction: ($, { command }) => $.evolve({ selectedBlock: null, error: null }).run(runWrite(command)),
    ClickedStitchAll: ($, { commands }) =>
      commands.length === 0
        ? $.model
        : $.evolve({ selectedBlock: null, hoveringStitchAll: false, error: null }).run(runWriteAll(commands)),
    ChangedStitchThreshold: ($, { minutes }) => $.evolve({ stitchThresholdMin: minutes }),
    HoveredStitchAll: ($, { active }) => $.evolve({ hoveringStitchAll: active }),
    ClickedOpenTask: ($, { taskId }) =>
      $.evolve({ selectedBlock: null })
        .emit(DayRibbonEvents.NavigatedTask())
        .run(Router.push(AppRoute, AppRoute.Task({ params: { id: taskId } })).pipe(Command.asNoop)),
    SucceededWrite: ($) => $.evolve({ error: null }),
    FailedWrite: ($, { reason }) =>
      $.evolve({
        error: refusalText(reason, "Could not update the timeline.", {
          TimeOverlap: "That time overlaps another entry.",
          InvalidInterval: "Pick a time between the neighboring bounds and not in the future.",
          CrossesMidnight: "Adjustments must stay within the same day.",
        }),
      }),
  },
  view: dayRibbonView,
});

export const DayRibbon = DayRibbonNoDeps.pipe(
  Component.provide([GetDayChart.layer, GetLinearKeys.layer, GetNow.layer, RunCommand.layer, RunCommands.layer]),
);
