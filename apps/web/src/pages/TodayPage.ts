import * as Component from "@effect/ui/Component";
import * as Head from "@effect/ui/Head";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import {
  type BoardColumn,
  Command as LindayCommand,
  runningMsOn,
  targetMinutesOn,
  type TimeOff,
  type WorkSchedule,
} from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { BoardItem } from "@/data/Reads";
import type { BadgeStatus } from "@/lib/badge";
import { type Card, toCard } from "@/lib/cards";
import { dayHoursText, workSpans } from "@/lib/dayHours";
import { formatDay, formatMs, formatTaskCount } from "@/lib/format";
import { workdayMinutesOn } from "@/lib/schedule";
import { addDays, dayPhase } from "@/lib/time";
import { dayOffOn } from "@/lib/timeOff";
import { type BoardDrop, boardDrop, dragData, type DropTarget, FROM_DAY_TYPE, TASK_TYPE } from "../board/drop";
import { elapsedSince, EVERY_MINUTE } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { BalanceChip } from "../components/BalanceChip";
import { StatusBadge } from "../components/StatusBadge";
import { TaskCard } from "../components/TaskCard";
import { TimeOffChip } from "../components/TimeOffChip";
import { GetBoard, MoveOnBoard } from "../io/board";
import { reportRefusal } from "../io/tasks";
import { GetLinearKeys } from "../io/linear";
import { GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { openTask } from "../app/routes";
import { HoldModal } from "../ui/holdModal";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { AlertTriangle, ChevronLeft, ChevronRight } from "../ui/icons";
import { MOVE_REFUSED, refusalText } from "@/lib/refusals";
import { Placeholder } from "../ui/Placeholder";

const localZone = DateTime.zoneMakeLocal();

const BoardColumnSchema = Schema.Literals(["todo", "inProgress", "done"]);

const COLUMNS: ReadonlyArray<{ readonly id: BoardColumn; readonly label: string; readonly badge: BadgeStatus }> = [
  { id: "todo", label: "Todo", badge: "todo" },
  { id: "inProgress", label: "In Progress", badge: "in_progress" },
  { id: "done", label: "Done", badge: "done" },
];

export const TodayPageMessage = UiSchema.TaggedEnum({
  ClickedPreviousDay: {},
  ClickedNextDay: {},
  /** The day's name in the header: back to today. */
  ClickedDayName: {},
  ClickedCard: { taskId: Schema.String },
  DroppedOnCard: {
    taskId: Schema.String,
    from: Schema.NullOr(Schema.String),
    onTaskId: Schema.String,
    lowerHalf: Schema.Boolean,
  },
  DroppedOnColumn: { taskId: Schema.String, from: Schema.NullOr(Schema.String), column: BoardColumnSchema },
  DraggedIntoColumn: { column: BoardColumnSchema },
  DraggedOutOfColumn: { column: BoardColumnSchema },
  ClickedCancelStart: {},
  ClickedStartNow: {},
  FailedMoveOnBoard: { reason: Schema.String },
});
export type TodayPageMessage = typeof TodayPageMessage.Type;

const NO_ITEMS: ReadonlyArray<BoardItem> = [];

const TodayPageDef = Html.component({
  name: "TodayPage",
  props: Schema.Struct({
    /** The day the board opens on: today, or the date of `/today/:date`. */
    initialDay: Schema.String,
    today: Schema.String,
  }),
  model: Schema.Struct({
    /** The day shown; the arrows step through days without changing the address. */
    day: Schema.String,
    /** The column a drag is over, highlighted. */
    over: Schema.NullOr(BoardColumnSchema),
    /** Why the last move was refused. */
    error: Schema.NullOr(Schema.String),
    /** A drop that would start work on another day's board, waiting for "Start now". */
    pendingStart: Schema.NullOr(Schema.Array(LindayCommand)),
  }),
  message: TodayPageMessage,
  queries: {
    // Another day's board shows "Loading..." until it is read, never the previous day's cards under the new date.
    board: { query: GetBoard, args: ({ model }) => ({ day: model.day }), dropPrevious: true },
    keys: { query: GetLinearKeys, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
    /**
     * The time cards are shown at, and a move is made at: a running card's
     * time as it changes, else by the minute, as today's forecast moves.
     */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const items = AsyncResult.getOrElse(queries.board, () => NO_ITEMS);
        const since = items.find((item) => item.task.runningSinceMs !== null)?.task.runningSinceMs;
        return since === undefined || since === null ? EVERY_MINUTE : elapsedSince(since);
      },
    },
  },
  // A refusal, a drag and a question belong to the moment, not to a history entry.
  restore: (model) => ({ ...model, over: null, error: null, pendingStart: null }),
});

const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];
const NO_TIME_OFF: ReadonlyArray<TimeOff> = [];

const cardsOf = (items: ReadonlyArray<BoardItem>, day: string, today: string, nowMs: number): ReadonlyArray<Card> =>
  items.map((item) => toCard(item, day, today, nowMs));

/** Moves on `day`'s board at `nowMs`, shown at once as `decide` will write it. */
const move = (day: string, commands: ReadonlyArray<LindayCommand>, nowMs: number) =>
  MoveOnBoard.make({ day, commands, nowMs }).pipe(
    reportRefusal((reason) => TodayPageMessage.FailedMoveOnBoard({ reason })),
  );

interface DropState {
  readonly props: { readonly today: string };
  readonly model: { readonly day: string };
  readonly queries: {
    readonly board: AsyncResult.AsyncResult<ReadonlyArray<BoardItem>, never>;
    readonly now: AsyncResult.AsyncResult<number, never>;
  };
}

/** What a drop does, judged against the board as shown. */
const judgeDrop = (
  $: DropState,
  drop: { readonly taskId: string; readonly from: string | null },
  target: DropTarget,
): BoardDrop => {
  const { day } = $.model;
  const nowMs = AsyncResult.getOrElse($.queries.now, () => 0);
  const cards = cardsOf(AsyncResult.getOrElse($.queries.board, () => NO_ITEMS), day, $.props.today, nowMs);
  return boardDrop(cards, drop.taskId, drop.from, target, day, $.props.today);
};

/** The Model's change for a judged drop, and the move it makes (the board is shown once the time is read). */
const afterDrop = ($: DropState, result: BoardDrop) => ({
  fields: {
    over: null,
    pendingStart: (pending: ReadonlyArray<LindayCommand> | null) =>
      result._tag === "ConfirmStart" ? result.commands : pending,
    error: (error: string | null) => (result._tag === "Move" ? null : error),
  },
  commands:
    result._tag === "Move" ? [move($.model.day, result.commands, AsyncResult.getOrElse($.queries.now, () => 0))] : [],
});

const DayHeader = (
  h: Html.H<TodayPageMessage>,
  options: {
    readonly day: string;
    readonly today: string;
    readonly cards: ReadonlyArray<Card>;
    readonly items: ReadonlyArray<BoardItem>;
    readonly nowMs: number;
    readonly versions: ReadonlyArray<WorkSchedule>;
    readonly timeOff: ReadonlyArray<TimeOff>;
  },
) => {
  const { day, today, cards, items, nowMs, versions, timeOff } = options;
  const dayOff = dayOffOn(versions, day, timeOff);
  const plannedMinutes = items.reduce((sum, item) => sum + (item.plannedMinutes ?? 0), 0);
  const trackedMs = cards.reduce((sum, card) => sum + card.trackedMs, 0);
  const runningSinceMs =
    day === today ? (items.find((item) => item.task.runningSinceMs !== null)?.task.runningSinceMs ?? null) : null;
  const work = workSpans(items.flatMap((item) => item.entries), runningSinceMs, nowMs, localZone);
  const done = cards.filter((card) => card.column === "done").length;
  const arrow = "rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground";

  return h.div.class("flex items-center justify-between border-b px-4 py-2.5").children(
    h.div.class("flex items-center gap-1").children(
      h.button
        .attrs({ type: "button", "aria-label": "Previous day" })
        .class(arrow)
        .on("click", TodayPageMessage.ClickedPreviousDay())
        .children(Icon(h, ChevronLeft, "h-4 w-4")),
      h.button
        .attr("type", "button")
        .class("rounded px-2 py-0.5 text-[13px] font-semibold hover:bg-accent/60")
        .on("click", TodayPageMessage.ClickedDayName())
        .children(formatDay(day, today)),
      h.button
        .attrs({ type: "button", "aria-label": "Next day" })
        .class(arrow)
        .on("click", TodayPageMessage.ClickedNextDay())
        .children(Icon(h, ChevronRight, "h-4 w-4")),
      dayOff !== null && TimeOffChip(h, { key: day, props: { off: dayOff, className: "ml-1.5" } }),
      day === today &&
        BalanceChip(h, {
          props: {
            today,
            targetMinutes: targetMinutesOn(versions, day, timeOff),
            runningMinutes: Math.floor(runningMsOn(runningSinceMs, today, nowMs, localZone) / 60_000),
          },
        }),
    ),
    h.div.class("flex items-center gap-4 text-[11px] text-muted-foreground").children(
      h.span(`${done}/${cards.length} done`),
      h.span(`${formatMs(plannedMinutes * 60_000)} planned`),
      h.span
        .class("tabular-nums")
        .children(
          dayHoursText({ day, today, trackedMs, work, nowMs, versions, timeOff, zone: localZone }),
        ),
    ),
  );
};

const BoardColumnView = (
  h: Html.H<TodayPageMessage>,
  options: {
    readonly column: (typeof COLUMNS)[number];
    readonly cards: ReadonlyArray<Card>;
    readonly over: boolean;
    readonly day: string;
    readonly keys: ReadonlyMap<string, string>;
    readonly workdayMinutes: number;
  },
) => {
  const { column, cards, over, day, keys, workdayMinutes } = options;
  return h.section
    .key(column.id)
    .attr("aria-label", column.label)
    .class("flex flex-1 flex-col border-r last:border-r-0")
    .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
    .on("drop", ({ data }) => TodayPageMessage.DroppedOnColumn({ ...dragData(data), column: column.id }))
    .on("dragenter", TodayPageMessage.DraggedIntoColumn({ column: column.id }))
    .on("dragleave", TodayPageMessage.DraggedOutOfColumn({ column: column.id }))
    .children(
      h.div.class("border-b px-3 py-2").children(
        h.div.class("flex items-center gap-2").children(
          StatusBadge(h, column.badge, { size: 12, decorative: true }),
          h.h3.class("text-[13px] font-medium").children(column.label),
          h.span
            .attr("aria-label", formatTaskCount(cards.length))
            .class("text-[11px] text-muted-foreground")
            .children(String(cards.length)),
        ),
      ),
      h.div.class("min-h-0 flex-1 overflow-y-auto p-1", over && "bg-accent/30").children(
        h.div.class("flex flex-col").children(
          cards.map((card) => {
            const { task } = card.item;
            return TaskCard(h, { card, issueKey: keys.get(task.id), workdayMinutes })
              .key(task.id)
              .draggable({ [TASK_TYPE]: task.id, [FROM_DAY_TYPE]: day }, { effectAllowed: "move" })
              .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
              .on("drop", ({ data, y, height }) =>
                TodayPageMessage.DroppedOnCard({ ...dragData(data), onTaskId: task.id, lowerHalf: y > height / 2 }),
              )
              .on("dragenter", TodayPageMessage.DraggedIntoColumn({ column: card.column }))
              .on("dragleave", TodayPageMessage.DraggedOutOfColumn({ column: card.column }))
              .on("click", TodayPageMessage.ClickedCard({ taskId: task.id }));
          }),
        ),
      ),
    );
};

/** Starting from another day's board: it starts now and moves to today, so it asks first. */
const StartNowDialog = (h: Html.H<TodayPageMessage>, day: string, today: string) =>
  h.div.class("fixed inset-0 z-50 flex items-center justify-center bg-black/40").children(
    h.div
      .attrs({ role: "dialog", "aria-label": "Start now" })
      .class("mx-4 w-full max-w-sm rounded-lg border bg-card p-4 shadow-lg")
      // The page's shortcuts wait for the answer.
      .onMount(HoldModal())
      .children(
        h.div.class("flex items-start gap-3").children(
          h.div
            .class("flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100")
            .children(Icon(h, AlertTriangle, "h-4 w-4 text-amber-600")),
          h.div.class("space-y-1").children(
            h.h3.class("text-[13px] font-semibold").children("Start now?"),
            h.p
              .class("text-[12px] text-muted-foreground")
              .children(
                `This board is for ${formatDay(day, today).toLowerCase()} (${dayPhase(day, today)}). Starting work tracks time from now and puts the task on today's board.`,
              ),
          ),
        ),
        h.div.class("mt-4 flex justify-end gap-2").children(
          Button(h, { variant: "outline", size: "sm", className: "h-auto py-1.5 text-[12px] hover:bg-accent/60" })
            .on("click", TodayPageMessage.ClickedCancelStart())
            .children("Cancel"),
          Button(h, { size: "sm", className: "h-auto py-1.5 text-[12px]" })
            .on("click", TodayPageMessage.ClickedStartNow())
            .children("Start now"),
        ),
      ),
  );

const todayPageView = TodayPageDef.view((h, model) => {
  const loading = Placeholder(h, "Loading...");
  if (!AsyncResult.isSuccess(h.queries.now)) return loading;
  const nowMs = h.queries.now.value;
  return AsyncResult.match(h.queries.board, {
    onInitial: () => loading,
    onFailure: () =>
      Placeholder(h, "This day could not be loaded.", { error: true }),
    onSuccess: ({ value: items }) => {
      const { today } = h.props;
      const { day } = model;
      const versions = AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS);
      const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => NO_TIME_OFF);
      const keys = AsyncResult.getOrElse(h.queries.keys, () => NO_KEYS);
      const workdayMinutes = workdayMinutesOn(versions, today);
      const cards = cardsOf(items, day, today, nowMs);
      return h.div.class("flex h-full flex-col").children(
        DayHeader(h, { day, today, cards, items, nowMs, versions, timeOff }),
        model.error !== null &&
          h.p
            .attr("role", "alert")
            .class("border-b bg-destructive/10 px-4 py-1.5 text-[12px] text-destructive")
            .children(model.error),
        h.div.class("flex min-h-0 flex-1").children(
          COLUMNS.map((column) =>
            BoardColumnView(h, {
              column,
              cards: cards.filter((card) => card.column === column.id),
              over: model.over === column.id,
              day,
              keys,
              workdayMinutes,
            }),
          ),
        ),
        model.pendingStart !== null && StartNowDialog(h, day, today),
      );
    },
  });
});

/** Another day: a question asked for the old day goes with it. */
const toDay = (day: string) => ({ day, pendingStart: null, error: null, over: null });

/**
 * A day's board: the day with arrows to the days around it and its name back
 * to today, its time off and (today) the balance, what is done, planned and
 * tracked against the day's hours, and the columns Todo, In Progress and Done.
 * Dragging a card between columns starts, pauses or finishes it; from the
 * backlog drawer it is planned for the day. Starting work on another day's
 * board asks first. A click opens the task.
 */
export const TodayPageNoDeps = TodayPageDef.make({
  init: ($) => ({ day: $.props.initialDay, over: null, error: null, pendingStart: null }),
  update: {
    ClickedPreviousDay: ($) => $.evolve(toDay(addDays($.model.day, -1))),
    ClickedNextDay: ($) => $.evolve(toDay(addDays($.model.day, 1))),
    ClickedDayName: ($) => $.evolve(toDay($.props.today)),
    ClickedCard: ($, { taskId }) =>
      $.run(openTask(taskId)),
    DroppedOnCard: ($, drop) => {
      const { fields, commands } = afterDrop(
        $,
        judgeDrop($, drop, { _tag: "Card", taskId: drop.onTaskId, lowerHalf: drop.lowerHalf }),
      );
      return $.evolve(fields).run(...commands);
    },
    DroppedOnColumn: ($, drop) => {
      const { fields, commands } = afterDrop($, judgeDrop($, drop, { _tag: "Column", column: drop.column }));
      return $.evolve(fields).run(...commands);
    },
    DraggedIntoColumn: ($, { column }) => $.evolve({ over: column }),
    DraggedOutOfColumn: ($, { column }) => $.evolve({ over: (over) => (over === column ? null : over) }),
    ClickedCancelStart: ($) => $.evolve({ pendingStart: null }),
    ClickedStartNow: ($) =>
      $.model.pendingStart === null
        ? $.model
        : $.evolve({ pendingStart: null, error: null }).run(
            move($.model.day, $.model.pendingStart, AsyncResult.getOrElse($.queries.now, () => 0)),
          ),
    FailedMoveOnBoard: ($, { reason }) => $.evolve({ error: refusalText(reason, MOVE_REFUSED) }),
  },
  head: () => [Head.title("Today")],
  view: todayPageView,
});

export const TodayPage = TodayPageNoDeps.pipe(
  Component.provide([
    GetBoard.layer,
    MoveOnBoard.layer,
    GetLinearKeys.layer,
    GetWorkSchedules.layer,
    GetTimeOff.layer,
    GetNow.layer,
  ]),
);
