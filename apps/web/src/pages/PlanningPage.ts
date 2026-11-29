import * as Component from "@effect/ui/Component";
import * as Head from "@effect/ui/Head";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import {
  type Command as LindayCommand,
  targetMinutesOn,
  type TimeOff,
  type WorkSchedule,
} from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { PlanItem } from "@/data/Reads";
import { type Card, toCard } from "@/lib/cards";
import { formatDay, formatTaskCount } from "@/lib/format";
import { formatHours, workdayMinutesOn } from "@/lib/schedule";
import { addDays } from "@/lib/time";
import { dayOffOn } from "@/lib/timeOff";
import { cn } from "@/lib/utils";
import { type DayTarget, dragData, FROM_DAY_TYPE, planningDrop, TASK_TYPE } from "../board/drop";
import { elapsedSince } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { TaskCard } from "../components/TaskCard";
import { TimeOffBadge } from "../components/TimeOffChip";
import { WeekBalance } from "../components/WeekBalance";
import { GetPlanning, PLANNING_DAYS } from "../io/board";
import { GetLinearKeys } from "../io/linear";
import { GetBalance, GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { reportRefusal, RunCommand } from "../io/tasks";
import { readyBalance } from "../model/balance";
import { openTask } from "../app/routes";
import { MOVE_REFUSED, refusalText } from "@/lib/refusals";
import { Placeholder } from "../ui/Placeholder";

export const PlanningPageMessage = UiSchema.TaggedEnum({
  ClickedCard: { taskId: Schema.String },
  DroppedOnCard: {
    taskId: Schema.String,
    from: Schema.NullOr(Schema.String),
    day: Schema.String,
    onTaskId: Schema.String,
    lowerHalf: Schema.Boolean,
  },
  DroppedOnDay: { taskId: Schema.String, from: Schema.NullOr(Schema.String), day: Schema.String },
  DraggedIntoDay: { day: Schema.String },
  DraggedOutOfDay: { day: Schema.String },
  FailedRunCommand: { reason: Schema.String },
});
export type PlanningPageMessage = typeof PlanningPageMessage.Type;

const NO_ITEMS: ReadonlyArray<PlanItem> = [];

/** When the running timer started, if it runs on a card shown. */
const runningSinceOf = (items: ReadonlyArray<PlanItem>): number | null =>
  items.find((item) => item.task.runningSinceMs !== null)?.task.runningSinceMs ?? null;

const PlanningPageDef = Html.component({
  name: "PlanningPage",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    /** The day a drag is over, highlighted. */
    over: Schema.NullOr(Schema.String),
    /** Why the last move was refused. */
    error: Schema.NullOr(Schema.String),
  }),
  message: PlanningPageMessage,
  queries: {
    planning: { query: GetPlanning, args: ({ props }) => ({ from: props.today }) },
    keys: { query: GetLinearKeys, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
    balance: { query: GetBalance, args: () => ({}) },
    /** The time a running card is shown at, while one runs. */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const since = runningSinceOf(AsyncResult.getOrElse(queries.planning, () => NO_ITEMS));
        return since === null ? undefined : elapsedSince(since);
      },
    },
  },
  restore: (model) => ({ ...model, over: null, error: null }),
});

const COLUMN_WIDTH = "300px";
const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];
const NO_TIME_OFF: ReadonlyArray<TimeOff> = [];

/** The planning days, from today. */
const daysFrom = (today: string): ReadonlyArray<string> =>
  Array.from({ length: PLANNING_DAYS }, (_, i) => addDays(today, i));

/** Each day's cards, in board order. */
const cardsByDay = (
  items: ReadonlyArray<PlanItem>,
  today: string,
  nowMs: number,
): ReadonlyMap<string, ReadonlyArray<Card>> => {
  const byDay = new Map<string, Card[]>(daysFrom(today).map((day) => [day, []]));
  for (const item of items) byDay.get(item.day)?.push(toCard(item, item.day, today, nowMs));
  return byDay;
};

/** The command a drop runs, judged against the days as shown. */
const dropCommand = (
  $: {
    readonly props: { readonly today: string };
    readonly queries: { readonly planning: AsyncResult.AsyncResult<ReadonlyArray<PlanItem>, never> };
  },
  drop: { readonly taskId: string; readonly from: string | null; readonly day: string },
  target: DayTarget,
): LindayCommand | null => {
  // Which cards a day shows does not depend on the time.
  const byDay = cardsByDay(AsyncResult.getOrElse($.queries.planning, () => NO_ITEMS), $.props.today, 0);
  const ids = new Map([...byDay].map(([day, cards]) => [day, cards.map((card) => card.item.task.id)]));
  return planningDrop(ids, drop.taskId, drop.from, drop.day, target);
};

const run = (command: LindayCommand | null) =>
  command === null
    ? []
    : [
        RunCommand.make({ command }).pipe(
          reportRefusal((reason) => PlanningPageMessage.FailedRunCommand({ reason })),
        ),
      ];

const DayColumn = (
  h: Html.H<PlanningPageMessage>,
  options: {
    readonly day: string;
    readonly today: string;
    readonly cards: ReadonlyArray<Card>;
    readonly over: boolean;
    readonly versions: ReadonlyArray<WorkSchedule>;
    readonly timeOff: ReadonlyArray<TimeOff>;
    /** Some day shown has time off, so every header keeps a line for it and the columns stay level. */
    readonly anyDayOff: boolean;
    readonly keys: ReadonlyMap<string, string>;
    readonly workdayMinutes: number;
  },
) => {
  const { day, today, cards, over, versions, timeOff, anyDayOff, keys, workdayMinutes } = options;
  const isToday = day === today;
  const dayOff = dayOffOn(versions, day, timeOff);
  const fullDay = dayOff?.fullDay === true;
  const targetMinutes = targetMinutesOn(versions, day, timeOff);
  // What is still to do on the day: its budgets, else what is left of the estimates.
  const plannedMinutes = cards.reduce((sum, card) => sum + (card.column === "done" ? 0 : (card.minutes ?? 0)), 0);
  const overPlanned = targetMinutes > 0 && plannedMinutes > targetMinutes;

  return h.section
    .key(day)
    .attr("aria-label", formatDay(day, today))
    .class("flex h-full shrink-0 flex-col border-r", isToday && "bg-accent/20")
    .style({ width: COLUMN_WIDTH })
    .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
    .on("drop", ({ data }) => PlanningPageMessage.DroppedOnDay({ ...dragData(data), day }))
    .on("dragenter", PlanningPageMessage.DraggedIntoDay({ day }))
    .on("dragleave", PlanningPageMessage.DraggedOutOfDay({ day }))
    .children(
      h.div.class(cn("border-b px-3 py-2.5", isToday && "border-b-2 border-b-primary")).children(
        h.div.class("flex items-center justify-between").children(
          h.div.class("flex items-center gap-2").children(
            h.h2.class("text-[13px] font-medium", isToday && "text-primary").children(formatDay(day, today)),
            h.span
              .attr("aria-label", formatTaskCount(cards.length))
              .class("text-[11px] text-muted-foreground")
              .children(String(cards.length)),
          ),
          h.span
            .attr(
              "title",
              fullDay
                ? "A day off: no hours to plan"
                : targetMinutes === 0
                  ? "No hours on this day in your work schedule"
                  : overPlanned
                    ? "More is planned than the day has hours"
                    : "Planned against the day's hours",
            )
            .class("text-[11px] tabular-nums", overPlanned ? "font-medium text-amber-600" : "text-muted-foreground")
            .children(
              fullDay
                ? "Day off"
                : targetMinutes === 0
                  ? "No hours"
                  : plannedMinutes === 0
                    ? formatHours(targetMinutes)
                    : `${formatHours(plannedMinutes)} / ${formatHours(targetMinutes)}`,
            ),
        ),
        anyDayOff &&
          h.div.class("mt-1.5 flex h-[18px] items-center").children(dayOff !== null && TimeOffBadge(h, dayOff)),
      ),
      // A day off reads as closed, and still takes a task dropped on it.
      h.div.class("relative min-h-0 flex-1 p-2", fullDay && "time-off-hatch", over && "bg-accent/30").children(
        fullDay &&
          cards.length === 0 &&
          !over &&
          h.p
            .class("pointer-events-none absolute inset-x-0 top-10 text-center text-[11px] text-muted-foreground")
            .children("Day off"),
        h.div.class("flex flex-col gap-2").children(
          cards.map((card) => {
            const { task } = card.item;
            return TaskCard(h, { card, issueKey: keys.get(task.id), workdayMinutes })
              .key(task.id)
              .draggable({ [TASK_TYPE]: task.id, [FROM_DAY_TYPE]: day }, { effectAllowed: "move" })
              .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
              .on("drop", ({ data, y, height }) =>
                PlanningPageMessage.DroppedOnCard({
                  ...dragData(data),
                  day,
                  onTaskId: task.id,
                  lowerHalf: y > height / 2,
                }),
              )
              .on("dragenter", PlanningPageMessage.DraggedIntoDay({ day }))
              .on("dragleave", PlanningPageMessage.DraggedOutOfDay({ day }))
              .on("click", PlanningPageMessage.ClickedCard({ taskId: task.id }));
          }),
        ),
      ),
    );
};

const planningPageView = PlanningPageDef.view((h, model) => {
  const loading = Placeholder(h, "Loading...");
  return AsyncResult.match(h.queries.planning, {
    onInitial: () => loading,
    onFailure: () =>
      Placeholder(h, "The plan could not be loaded.", { error: true }),
    onSuccess: ({ value: items }) => {
      const nowMs = AsyncResult.getOrElse(h.queries.now, () => null);
      if (nowMs === null && runningSinceOf(items) !== null) return loading;
      const { today } = h.props;
      const versions = AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS);
      const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => NO_TIME_OFF);
      const keys = AsyncResult.getOrElse(h.queries.keys, () => NO_KEYS);
      const workdayMinutes = workdayMinutesOn(versions, today);
      const days = daysFrom(today);
      const anyDayOff = days.some((day) => dayOffOn(versions, day, timeOff) !== null);
      const byDay = cardsByDay(items, today, nowMs ?? 0);
      const balance = readyBalance(
        AsyncResult.getOrElse(h.queries.balance, () => undefined),
        versions,
        timeOff,
        today,
      );
      return h.div.class("flex h-full flex-col overflow-x-auto").children(
        WeekBalance(h, balance?.balance ?? null, today),
        model.error !== null &&
          h.p
            .attr("role", "alert")
            .class("sticky left-0 border-b bg-destructive/10 px-4 py-1.5 text-[12px] text-destructive")
            .children(model.error),
        h.div.class("flex min-h-0 flex-1").children(
          days.map((day) =>
            DayColumn(h, {
              day,
              today,
              cards: byDay.get(day) ?? [],
              over: model.over === day,
              versions,
              timeOff,
              anyDayOff,
              keys,
              workdayMinutes,
            }),
          ),
        ),
      );
    },
  });
});

/**
 * The "Week" tab: this week's balance, then ten days from today, each with its
 * tasks and what is planned against its hours, its time off, and a hatch on a
 * day off. A task dragged from the backlog drawer is planned for the day it
 * lands on, within a day reordered, onto another day rescheduled, back to the
 * drawer unplanned (the drawer's drop). A click opens the task.
 */
export const PlanningPageNoDeps = PlanningPageDef.make({
  init: () => ({ over: null, error: null }),
  update: {
    ClickedCard: ($, { taskId }) =>
      $.run(openTask(taskId)),
    DroppedOnCard: ($, drop) =>
      $.evolve({ over: null, error: null }).run(
        ...run(dropCommand($, drop, { _tag: "Card", taskId: drop.onTaskId, lowerHalf: drop.lowerHalf })),
      ),
    DroppedOnDay: ($, drop) => $.evolve({ over: null, error: null }).run(...run(dropCommand($, drop, { _tag: "Day" }))),
    DraggedIntoDay: ($, { day }) => $.evolve({ over: day }),
    DraggedOutOfDay: ($, { day }) => $.evolve({ over: (over) => (over === day ? null : over) }),
    FailedRunCommand: ($, { reason }) => $.evolve({ error: refusalText(reason, MOVE_REFUSED) }),
  },
  head: () => [Head.title("Week")],
  view: planningPageView,
});

export const PlanningPage = PlanningPageNoDeps.pipe(
  Component.provide([
    GetPlanning.layer,
    GetLinearKeys.layer,
    GetWorkSchedules.layer,
    GetTimeOff.layer,
    GetBalance.layer,
    GetNow.layer,
    RunCommand.layer,
  ]),
);
