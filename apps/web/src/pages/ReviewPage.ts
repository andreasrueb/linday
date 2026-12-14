import * as Component from "effect/ui/Component";
import * as Head from "effect/ui/Head";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import type { TimeOff, WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { DayStat } from "@/data/Reads";
import { dayParts, formatDay } from "@/lib/format";
import { reviewDays } from "@/lib/reviewDays";
import { dayPhase } from "@/lib/time";
import { dayOffOn } from "@/lib/timeOff";
import { cn } from "@/lib/utils";
import { BalanceView } from "../components/BalanceView";
import { CycleDetail } from "../components/CycleDetail";
import { CycleMenu } from "../components/CycleMenu";
import { ProgressRing } from "../components/ProgressRing";
import { TimeOffBadge } from "../components/TimeOffChip";
import { GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { GetStats } from "../io/tasks";
import { badgeClass } from "../ui/Badge";
import { Segmented } from "../ui/Segmented";
import { Placeholder } from "../ui/Placeholder";

/** What Review shows: the overtime balance, or the timeline of days. */
export const ReviewMode = Schema.Literals(["balance", "days"]);
export type ReviewMode = typeof ReviewMode.Type;

// ---------------------------------------------------------------------------
// Days: every day from the first with plans, time or completions up to today
// (`reviewDays`), then the later days with plans, the newest first.
// ---------------------------------------------------------------------------

export const DaysTimelineMessage = UiSchema.TaggedEnum({
  ChangedStats: {},
  ClickedDay: { day: Schema.String },
  Scrolled: {},
});
export type DaysTimelineMessage = typeof DaysTimelineMessage.Type;

const DaysTimelineDef = Html.component({
  name: "DaysTimeline",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    /** The one day opened, accordion style. */
    expanded: Schema.NullOr(Schema.String),
    /** Whether the days were read and today's row scrolled to, which happens once. */
    shown: Schema.Boolean,
    /** Today's day among the days read last, which opens when it first appears and nothing else is open. */
    seenToday: Schema.NullOr(Schema.String),
  }),
  message: DaysTimelineMessage,
  queries: {
    stats: { query: GetStats, args: () => ({}), onChange: () => DaysTimelineMessage.ChangedStats() },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
  },
});

/** Today's row, scrolled to once the days are read. */
const TodayRow = Html.ref("ReviewTodayRow", "div");

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];
const NO_TIME_OFF: ReadonlyArray<TimeOff> = [];

const CycleRow = (
  h: Html.H<DaysTimelineMessage>,
  options: {
    readonly stat: DayStat;
    readonly today: string;
    readonly expanded: boolean;
    readonly isFirst: boolean;
    readonly isLast: boolean;
    readonly versions: ReadonlyArray<WorkSchedule>;
    readonly timeOff: ReadonlyArray<TimeOff>;
  },
) => {
  const { stat, today, expanded, isFirst, isLast } = options;
  const dayOff = dayOffOn(options.versions, stat.day, options.timeOff);
  const date = dayParts(stat.day);
  const phase = dayPhase(stat.day, today);
  const isCurrent = phase === "today";
  const isFutureDay = phase === "future";
  const completionPct = stat.plannedTasks > 0 ? Math.min(100, Math.round((stat.completedTasks / stat.plannedTasks) * 100)) : 0;
  const isComplete = stat.plannedTasks > 0 && stat.completedTasks >= stat.plannedTasks;
  const dot = isCurrent ? "current" : isComplete ? "complete" : isFutureDay ? "future" : "default";
  const badge = "text-[10px] px-1.5 py-0";

  return h.div.class("relative flex").children(
    // The date and the timeline's dot.
    h.div
      .class("flex w-16 shrink-0 items-start pt-px")
      .children(
        h.span
          .class("w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground")
          .children(date.month, h.br, date.day),
        h.div
          .class("relative ml-2 flex w-3 shrink-0 flex-col items-center self-stretch")
          .children(
            !isFirst && h.div.class("absolute top-0 h-[9px] w-px bg-border"),
            h.div.class(
              cn(
                "relative z-10 mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full",
                dot === "current" && "bg-primary",
                dot === "complete" && "bg-green-500",
                dot === "future" && "border-2 border-border bg-background",
                dot === "default" && "bg-muted-foreground/40",
              ),
            ),
            !isLast && h.div.class("w-px flex-1 bg-border"),
          ),
      ),
    h.div.class("min-w-0 flex-1 pb-6 pl-3").children(
      h.button
        .class("flex w-full items-center gap-3 py-0.5 transition-colors hover:opacity-80")
        .on("click", DaysTimelineMessage.ClickedDay({ day: stat.day }))
        .children(
          h.span.class("shrink-0 text-[13px] font-medium text-foreground").children(formatDay(stat.day, today)),
          isCurrent
            ? h.div
                .class(
                  badgeClass({
                    className: `bg-blue-500/15 text-blue-600 hover:bg-blue-500/20 border-blue-500/20 ${badge}`,
                  }),
                )
                .children("Current")
            : isComplete &&
                h.div
                  .class(
                    badgeClass({
                      className: `bg-green-500/15 text-green-600 hover:bg-green-500/20 border-green-500/20 ${badge}`,
                    }),
                  )
                  .children("Completed"),
          dayOff !== null && TimeOffBadge(h, dayOff),
          h.div.class("ml-auto flex items-center gap-4").children(
            ProgressRing(h, {
              value: completionPct,
              size: 18,
              strokeWidth: 2,
              variant: isComplete ? "complete" : isCurrent ? "current" : "default",
            }),
            h.span
              .class("text-[11px] tabular-nums text-muted-foreground")
              .children(String(stat.completedTasks), " ", isComplete ? "completed" : "done"),
            h.span.class("text-[11px] tabular-nums text-muted-foreground").children(String(stat.plannedTasks), " planned"),
          ),
        ),
      expanded &&
        h.div
          .class("relative mt-3 rounded-lg border border-border bg-card")
          .children(
            !isCurrent &&
              !isFutureDay &&
              h.div
                .class("absolute right-2 top-2 z-10")
                .children(CycleMenu(h, { key: stat.day, props: { day: stat.day, today } })),
            CycleDetail(h, { key: stat.day, props: { stat, today } }),
          ),
    ),
  );
};

const daysTimelineView = DaysTimelineDef.view((h, model) =>
  AsyncResult.match(h.queries.stats, {
    onInitial: () => Placeholder(h, "Loading..."),
    onFailure: () => Placeholder(h, "The days could not be loaded.", { error: true }),
    onSuccess: ({ value: { days } }) => {
      const { today } = h.props;
      if (days.length === 0) {
        return Placeholder(h, "No days yet. Plan tasks for days on the Week tab.");
      }
      const versions = AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS);
      const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => NO_TIME_OFF);
      // Newest first. An opened day adds the running timer's time itself (`CycleDetail`).
      const sorted = reviewDays(days, today).toReversed();
      return h.div.class("px-6 pt-6 pb-8").children(
        sorted.map((stat, i) => {
          const row = h.div.key(stat.day).children(
            CycleRow(h, {
              stat,
              today,
              expanded: model.expanded === stat.day,
              isFirst: i === 0,
              isLast: i === sorted.length - 1,
              versions,
              timeOff,
            }),
          );
          return dayPhase(stat.day, today) === "today" ? row.ref(TodayRow) : row;
        }),
      );
    },
  }),
);

export const DaysTimelineNoDeps = DaysTimelineDef.make({
  init: () => ({ expanded: null, shown: false, seenToday: null }),
  update: {
    // Today's day opens when it appears, unless another is open; the first read scrolls to it.
    ChangedStats: ($) => {
      if (!AsyncResult.isSuccess($.queries.stats)) return $.model;
      const todays =
        reviewDays($.queries.stats.value.days, $.props.today).find((stat) => dayPhase(stat.day, $.props.today) === "today")
          ?.day ?? null;
      const opened = $.evolve({
        seenToday: todays,
        expanded: (expanded) => (todays !== $.model.seenToday && expanded === null ? todays : expanded),
        shown: true,
      });
      return $.model.shown
        ? opened
        : opened.run(
            HtmlCommand.scrollIntoView(TodayRow, () => DaysTimelineMessage.Scrolled(), {
              block: "start",
              behavior: "smooth",
            }),
          );
    },
    ClickedDay: ($, { day }) => $.evolve({ expanded: (open) => (open === day ? null : day) }),
    Scrolled: ($) => $.model,
  },
  view: daysTimelineView,
});

const DaysTimeline = DaysTimelineNoDeps.pipe(Component.provide([GetStats.layer, GetWorkSchedules.layer, GetTimeOff.layer]));

// ---------------------------------------------------------------------------
// The page.
// ---------------------------------------------------------------------------

const ReviewPageMessage = UiSchema.TaggedEnum({ ClickedMode: { mode: ReviewMode } });
export type ReviewPageMessage = typeof ReviewPageMessage.Type;

/** `RequestedMode`: Balance or Days was chosen; the root keeps it while the app runs. */
const ReviewPageEvents = UiSchema.TaggedEnum({ RequestedMode: { mode: ReviewMode } });

const ReviewPageDef = Html.component({
  name: "ReviewPage",
  props: Schema.Struct({ today: Schema.String, mode: ReviewMode }),
  model: Schema.Struct({}),
  message: ReviewPageMessage,
  events: ReviewPageEvents,
});

/** Review: the timeline of days with today's opened (shown first), or the overtime balance. */
export const ReviewPage = ReviewPageDef.make({
  init: () => ({}),
  update: { ClickedMode: ($, { mode }) => $.emit(ReviewPageEvents.RequestedMode({ mode })) },
  head: () => [Head.title("Review")],
  view: (h) => {
    const { today, mode } = h.props;
    return h.div.class("flex h-full flex-col").children(
      h.div.class("flex items-center gap-3 border-b px-6 py-2").children(
        h.h1.class("text-[13px] font-semibold").children("Review"),
        Segmented(h, {
          label: "Review",
          value: mode,
          options: [
            ["days", "Days"],
            ["balance", "Balance"],
          ],
          onChange: (mode) => ReviewPageMessage.ClickedMode({ mode }),
        }),
      ),
      h.div
        .class("min-h-0 flex-1 overflow-y-auto")
        .children(mode === "balance" ? BalanceView(h, { props: { today } }) : DaysTimeline(h, { props: { today } })),
    );
  },
});
