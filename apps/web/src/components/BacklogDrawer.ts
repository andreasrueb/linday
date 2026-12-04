import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import type { WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { TaskSummary } from "@/data/Reads";
import { BacklogView, IDLE_SEARCH_CREATE, labelChoices, SearchCreate, visibleTasks, withoutFilters } from "@/lib/backlogView";
import { formatEstimate } from "@/lib/format";
import {
  animates,
  DragState,
  dragEnded,
  dragStarted,
  listsChanged,
  dropped,
  droppedOnGap,
  enteredList,
  enteredTask,
  leftList,
  NO_DRAG,
  overTask,
  pendingLanding,
} from "@/lib/dragState";
import { workdayMinutesOn } from "@/lib/schedule";
import { dragData, DRAWER_LIST, type DrawerDrop, type DrawerTarget, drawerDrop, drawerGap, TASK_TYPE } from "../board/drop";
import { EVERY_MINUTE } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { MoveOnBoard } from "../io/board";
import { GetLinearKeys } from "../io/linear";
import { GetWorkSchedules } from "../io/schedule";
import { CreateTask, createFromSearch, createSubmitted, GetBacklog, GetLabels, reportRefusal, RunCommand } from "../io/tasks";
import { AppRoute, openTask } from "../app/routes";
import { DropGap } from "../ui/DropGap";
import { Icon } from "../ui/Icon";
import { Maximize2, Plus } from "../ui/icons";
import { BacklogContextMenu } from "./BacklogContextMenu";
import { BacklogFilterBar } from "./BacklogFilterBar";
import { BacklogNoMatch } from "./BacklogNoMatch";
import { CreateTaskDialog } from "./CreateTaskDialog";
import { MOVE_REFUSED, refusalText } from "@/lib/refusals";

export const BacklogDrawerMessage = UiSchema.TaggedEnum({
  RequestedQuery: { query: Schema.String },
  RequestedViewFromFilterBar: { view: BacklogView },
  ClickedAddTask: {},
  RequestedCloseCreateTask: {},
  SubmittedCreateTask: {
    title: Schema.String,
    description: Schema.optional(Schema.String),
    estimateMinutes: Schema.optional(Schema.Number),
  },
  ClickedCreateFromSearch: { title: Schema.String },
  SucceededCreateFromSearch: {},
  FailedCreateFromSearch: {},
  ClickedClearFilters: {},
  ClickedTask: { taskId: Schema.String },
  DroppedOnRow: {
    taskId: Schema.String,
    from: Schema.NullOr(Schema.String),
    onTaskId: Schema.String,
    lowerHalf: Schema.Boolean,
  },
  DroppedBelowRows: { taskId: Schema.String, from: Schema.NullOr(Schema.String) },
  /** Into the drawer's free space, below its `count` rows. */
  DraggedIntoDrawer: { count: Schema.Number },
  DraggedIntoRow: { index: Schema.Number },
  DraggedOverRow: { index: Schema.Number, lowerHalf: Schema.Boolean },
  DraggedOutOfDrawer: {},
  StartedDraggingRow: { taskId: Schema.String },
  EndedDraggingRow: {},
  ChangedBacklog: {},
  FailedMove: { reason: Schema.String },
});
export type BacklogDrawerMessage = typeof BacklogDrawerMessage.Type;

/** `RequestedView`: the sort or filters changed; the root keeps them, shared with the backlog list. */
const BacklogDrawerEvents = UiSchema.TaggedEnum({ RequestedView: { view: BacklogView } });

const BacklogDrawerDef = Html.component({
  name: "BacklogDrawer",
  props: Schema.Struct({
    today: Schema.String,
    view: BacklogView,
    /** Offer to create tasks ("+", a search's "Create"): not while Linear is connected (`createsTasks`). */
    canCreate: Schema.Boolean,
  }),
  model: Schema.Struct({
    /** The search text: for the moment, so the next time the drawer opens it shows everything the filters allow. */
    query: Schema.String,
    creating: Schema.Boolean,
    /** A drag over the drawer: lit, where a row dragged within it would land, the row dragged from here. */
    drag: DragState,
    /** Why the last move was refused. */
    error: Schema.NullOr(Schema.String),
    searchCreate: SearchCreate,
  }),
  message: BacklogDrawerMessage,
  events: BacklogDrawerEvents,
  queries: {
    backlog: {
      query: GetBacklog,
      args: ({ props }) => ({ today: props.today }),
      onChange: () => BacklogDrawerMessage.ChangedBacklog(),
    },
    keys: { query: GetLinearKeys, args: () => ({}) },
    labels: { query: GetLabels, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    /** The time a move off a board is made at: read while a drag is over the drawer. */
    now: { query: GetNow, args: ({ model }) => (model.drag.over !== null ? EVERY_MINUTE : undefined) },
  },
  restore: (model) => ({ ...model, creating: false, drag: NO_DRAG, error: null, searchCreate: IDLE_SEARCH_CREATE }),
});

const NO_TASKS: ReadonlyArray<TaskSummary> = [];
const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/** The backlog's tasks, and the ones the search and filters show, in the view's order. */
const tasksOf = (
  queries: {
    readonly backlog: AsyncResult.AsyncResult<ReadonlyArray<TaskSummary>, unknown>;
    readonly keys: AsyncResult.AsyncResult<ReadonlyMap<string, string>, unknown>;
  },
  view: BacklogView,
  query: string,
) => {
  const all = AsyncResult.getOrElse(queries.backlog, () => NO_TASKS);
  const keys = AsyncResult.getOrElse(queries.keys, () => NO_KEYS);
  return { all, keys, visible: visibleTasks(all, keys, view, query) };
};

const backlogDrawerView = BacklogDrawerDef.view((h, model) => {
  const { today, view } = h.props;
  const { all, keys, visible } = tasksOf(h.queries, view, model.query);
  const workdayMinutes = workdayMinutesOn(
    AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS),
    today,
  );
  const choices = labelChoices(
    all,
    AsyncResult.getOrElse(h.queries.labels, () => []),
    view.labels,
  );
  const { drag } = model;
  const over = drag.over !== null;
  const shownIds = visible.map((task) => task.id);
  const gap = drawerGap(drag, visible, view.sort);
  const landing = pendingLanding(drag, () => shownIds);

  return h.aside
    .attr("aria-label", "Backlog")
    .class("flex w-72 shrink-0 flex-col border-l bg-sidebar")
    .children(
      // One row: the top bar button already names the drawer and counts the backlog.
      h.div.class("flex items-center gap-1 border-b px-2 py-2").children(
        BacklogFilterBar(h, {
          props: {
            view,
            query: model.query,
            total: all.length,
            shown: visible.length,
            labels: choices.labels,
            noLabel: choices.noLabel,
            hasSources: keys.size > 0 || view.sources.length > 0,
            count: true,
            placeholder: "Search backlog",
            grouping: false,
            side: "left",
            className: "flex-1",
          },
          onEmit: {
            RequestedQuery: ({ query }) => BacklogDrawerMessage.RequestedQuery({ query }),
            RequestedView: ({ view }) => BacklogDrawerMessage.RequestedViewFromFilterBar({ view }),
          },
        }),
        h.a
          .attrs({
            href: AppRoute.print(AppRoute.Backlog()),
            "aria-label": "Open the backlog list",
            title: "Open as a list, grouped by label",
          })
          .class("rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground")
          .children(Icon(h, Maximize2, "size-3.5")),
        h.props.canCreate &&
          h.button
            .attrs({ type: "button", "aria-label": "Add task" })
            .class("rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground")
            .on("click", BacklogDrawerMessage.ClickedAddTask())
            .children(Icon(h, Plus, "size-4")),
      ),
      model.error !== null && h.p.attr("role", "alert").class("px-3 py-1.5 text-[12px] text-destructive").children(model.error),
      h.div
        .class("min-h-0 flex-1 overflow-y-auto p-2 transition-colors", over && "bg-accent/30")
        .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
        .on("drop", ({ data }) => BacklogDrawerMessage.DroppedBelowRows(dragData(data)))
        .on("dragenter", BacklogDrawerMessage.DraggedIntoDrawer({ count: visible.length }))
        .on("dragleave", BacklogDrawerMessage.DraggedOutOfDrawer())
        .children(
          all.length === 0 &&
            !over &&
            h.p
              .class("px-2 py-6 text-center text-[12px] text-muted-foreground")
              .children(
                h.props.canCreate
                  ? "Nothing in the backlog. Add a task with +, or drop one here from a day to unplan it."
                  : "Nothing in the backlog. Your Linear issues appear here after the next sync; drop a task here from a day to unplan it.",
              ),
          all.length > 0 &&
            visible.length === 0 &&
            !over &&
            BacklogNoMatch(h, {
              query: model.query,
              view,
              onCreate: h.props.canCreate ? (title) => BacklogDrawerMessage.ClickedCreateFromSearch({ title }) : null,
              creating: model.searchCreate._tag === "Creating",
              onClearFilters: BacklogDrawerMessage.ClickedClearFilters(),
              className: "py-6",
            }),
          visible.map((task, index) => {
            const key = keys.get(task.id);
            return (
              h.div
                .key(task.id)
                .class("pb-1", drag.source?.taskId === task.id && "drag-source", landing === task.id && "hidden")
                .draggable({ [TASK_TYPE]: task.id }, { effectAllowed: "move" })
                .on("dragstart", BacklogDrawerMessage.StartedDraggingRow({ taskId: task.id }))
                .on("dragend", BacklogDrawerMessage.EndedDraggingRow())
                .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
                .on("drop", ({ data, y, height }) =>
                  BacklogDrawerMessage.DroppedOnRow({ ...dragData(data), onTaskId: task.id, lowerHalf: y > height / 2 }),
                )
                // A row is a drop target of its own: the drag leaves the list for it, but is still over the drawer.
                .on("dragenter", BacklogDrawerMessage.DraggedIntoRow({ index }))
                .on("dragover", ({ y, height }) => BacklogDrawerMessage.DraggedOverRow({ index, lowerHalf: y > height / 2 }))
                .on("dragleave", BacklogDrawerMessage.DraggedOutOfDrawer())
                .children(
                  DropGap(h, { open: gap === index, animates: animates(drag), size: "chip", at: task.id }),
                  BacklogContextMenu(h, {
                    key: task.id,
                    props: {
                      task,
                      today,
                      linearKey: key ?? null,
                      query: model.query,
                      estimate: task.estimateMinutes === null ? null : formatEstimate(task.estimateMinutes, workdayMinutes),
                      look: "card",
                    },
                    onEmit: { Clicked: () => BacklogDrawerMessage.ClickedTask({ taskId: task.id }) },
                  }),
                )
            );
          }),
          DropGap(h, { open: gap === visible.length, animates: animates(drag), size: "chip", at: "end" }),
        ),
      model.creating &&
        CreateTaskDialog(h, {
          props: { today },
          onEmit: {
            Submitted: ({ title, description, estimateMinutes }) =>
              BacklogDrawerMessage.SubmittedCreateTask({ title, description, estimateMinutes }),
            RequestedClose: () => BacklogDrawerMessage.RequestedCloseCreateTask(),
          },
        }),
    );
});

/** What a drop on the drawer runs: the move off a day's plan at `nowMs`, or the backlog's new order. */
const dropCommands = (result: DrawerDrop, taskId: string, nowMs: number) => {
  switch (result._tag) {
    case "Unplan":
      return [
        MoveOnBoard.make({ day: result.day, commands: [{ _tag: "Unplan", taskId, day: result.day }], nowMs }).pipe(
          reportRefusal((reason) => BacklogDrawerMessage.FailedMove({ reason })),
        ),
      ];
    case "Reorder":
      return [
        RunCommand.make({ command: { _tag: "ReorderTask", taskId, afterTaskId: result.afterTaskId } }).pipe(
          reportRefusal((reason) => BacklogDrawerMessage.FailedMove({ reason })),
        ),
      ];
    case "Nothing":
      return [];
  }
};

/**
 * A drop on the drawer: the move it runs, judged against the tasks shown. A
 * reorder keeps its gap until the drawer shows the row there; a card from a
 * board opened none.
 */
const dropOn = (
  $: {
    readonly props: { readonly view: BacklogView };
    readonly model: { readonly query: string; readonly drag: DragState };
    readonly queries: Parameters<typeof tasksOf>[0] & { readonly now: AsyncResult.AsyncResult<number, unknown> };
  },
  taskId: string,
  from: string | null,
  target: DrawerTarget,
) => {
  const { visible } = tasksOf($.queries, $.props.view, $.model.query);
  const result = drawerDrop(visible, taskId, from, target, $.props.view.sort);
  const drag =
    result._tag === "Reorder" ? droppedOnGap($.model.drag, taskId, () => visible.map((task) => task.id)) : dropped($.model.drag);
  return {
    drag,
    commands: dropCommands(
      result,
      taskId,
      AsyncResult.getOrElse($.queries.now, () => 0),
    ),
  };
};

/**
 * The backlog beside the current view: search and filter it, drag a task
 * onto a board to plan it, back here to unplan it, or within it to reorder
 * it (in manual order); a click opens the task, a right click its menu.
 */
export const BacklogDrawerNoDeps = BacklogDrawerDef.make({
  init: () => ({ query: "", creating: false, drag: NO_DRAG, error: null, searchCreate: IDLE_SEARCH_CREATE }),
  update: {
    RequestedQuery: ($, { query }) => $.evolve({ query }),
    RequestedViewFromFilterBar: ($, { view }) => $.emit(BacklogDrawerEvents.RequestedView({ view })),
    ClickedAddTask: ($) => $.evolve({ creating: true }),
    RequestedCloseCreateTask: ($) => $.evolve({ creating: false }),
    SubmittedCreateTask: ($, submitted) => $.evolve({ creating: false }).run(createSubmitted(submitted)),
    ClickedCreateFromSearch: ($, { title }) =>
      // A second Create before the first is done would make the task twice.
      $.model.searchCreate._tag === "Creating"
        ? $.model
        : $.evolve({ searchCreate: { _tag: "Creating" } }).run(
            createFromSearch<BacklogDrawerMessage>(title, {
              succeeded: BacklogDrawerMessage.SucceededCreateFromSearch(),
              failed: BacklogDrawerMessage.FailedCreateFromSearch(),
            }),
          ),
    SucceededCreateFromSearch: ($) => $.evolve({ query: "", searchCreate: IDLE_SEARCH_CREATE }),
    FailedCreateFromSearch: ($) => $.evolve({ searchCreate: IDLE_SEARCH_CREATE }),
    ClickedClearFilters: ($) =>
      $.evolve({ query: "" }).emit(BacklogDrawerEvents.RequestedView({ view: withoutFilters($.props.view) })),
    ClickedTask: ($, { taskId }) => $.run(openTask(taskId)),
    DroppedOnRow: ($, { taskId, from, onTaskId, lowerHalf }) => {
      const { drag, commands } = dropOn($, taskId, from, { _tag: "Row", taskId: onTaskId, lowerHalf });
      return $.evolve({ drag, error: null }).run(...commands);
    },
    DroppedBelowRows: ($, { taskId, from }) => {
      const { drag, commands } = dropOn($, taskId, from, { _tag: "End" });
      return $.evolve({ drag, error: null }).run(...commands);
    },
    DraggedIntoDrawer: ($, { count }) => $.evolve({ drag: (drag) => enteredList(drag, DRAWER_LIST, count) }),
    DraggedIntoRow: ($, { index }) => $.evolve({ drag: (drag) => enteredTask(drag, DRAWER_LIST, index) }),
    DraggedOverRow: ($, { index, lowerHalf }) => $.evolve({ drag: (drag) => overTask(drag, DRAWER_LIST, index, lowerHalf) }),
    DraggedOutOfDrawer: ($) => $.evolve({ drag: (drag) => leftList(drag, DRAWER_LIST) }),
    StartedDraggingRow: ($, { taskId }) => $.evolve({ drag: (drag) => dragStarted(drag, taskId, DRAWER_LIST) }),
    EndedDraggingRow: ($) => $.evolve({ drag: dragEnded }),
    ChangedBacklog: ($) => {
      const { visible } = tasksOf($.queries, $.props.view, $.model.query);
      return $.evolve({ drag: (drag) => listsChanged(drag, () => visible.map((task) => task.id)) });
    },
    FailedMove: ($, { reason }) => $.evolve({ error: refusalText(reason, MOVE_REFUSED), drag: dropped }),
  },
  view: backlogDrawerView,
});

export const BacklogDrawer = BacklogDrawerNoDeps.pipe(
  Component.provide([
    GetBacklog.layer,
    GetLinearKeys.layer,
    GetLabels.layer,
    GetWorkSchedules.layer,
    MoveOnBoard.layer,
    GetNow.layer,
    CreateTask.layer,
    RunCommand.layer,
  ]),
);
