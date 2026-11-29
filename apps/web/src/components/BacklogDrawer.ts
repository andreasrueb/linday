import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import type { WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { TaskSummary } from "@/data/Reads";
import { BacklogView, IDLE_SEARCH_CREATE, labelChoices, SearchCreate, visibleTasks, withoutFilters } from "@/lib/backlogView";
import { formatEstimate } from "@/lib/format";
import { workdayMinutesOn } from "@/lib/schedule";
import { dragData, type DrawerDrop, type DrawerTarget, drawerDrop, TASK_TYPE } from "../board/drop";
import { EVERY_MINUTE } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { MoveOnBoard } from "../io/board";
import { GetLinearKeys } from "../io/linear";
import { GetWorkSchedules } from "../io/schedule";
import {
  CreateTask,
  createFromSearch,
  createSubmitted,
  GetBacklog,
  GetLabels,
  reportRefusal,
  RunCommand,
} from "../io/tasks";
import { AppRoute, openTask } from "../app/routes";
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
  DraggedIntoDrawer: {},
  DraggedOutOfDrawer: {},
  FailedMove: { reason: Schema.String },
});
export type BacklogDrawerMessage = typeof BacklogDrawerMessage.Type;

/** `RequestedView`: the sort or filters changed; the root keeps them, shared with the backlog list. */
export const BacklogDrawerEvents = UiSchema.TaggedEnum({ RequestedView: { view: BacklogView } });

const BacklogDrawerDef = Html.component({
  name: "BacklogDrawer",
  props: Schema.Struct({ today: Schema.String, view: BacklogView }),
  model: Schema.Struct({
    /** The search text: for the moment, so the next time the drawer opens it shows everything the filters allow. */
    query: Schema.String,
    creating: Schema.Boolean,
    /** A drag is over the drawer: its free space or a row. */
    over: Schema.Boolean,
    /** Why the last move was refused. */
    error: Schema.NullOr(Schema.String),
    searchCreate: SearchCreate,
  }),
  message: BacklogDrawerMessage,
  events: BacklogDrawerEvents,
  queries: {
    backlog: { query: GetBacklog, args: ({ props }) => ({ today: props.today }) },
    keys: { query: GetLinearKeys, args: () => ({}) },
    labels: { query: GetLabels, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    /** The time a move off a board is made at: read while a drag is over the drawer. */
    now: { query: GetNow, args: ({ model }) => (model.over ? EVERY_MINUTE : undefined) },
  },
  restore: (model) => ({ ...model, creating: false, over: false, error: null, searchCreate: IDLE_SEARCH_CREATE }),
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
  const workdayMinutes = workdayMinutesOn(AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS), today);
  const choices = labelChoices(all, AsyncResult.getOrElse(h.queries.labels, () => []), view.labels);

  return h.aside.attr("aria-label", "Backlog").class("flex w-72 shrink-0 flex-col border-l bg-sidebar").children(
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
      h.button
        .attrs({ type: "button", "aria-label": "Add task" })
        .class("rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground")
        .on("click", BacklogDrawerMessage.ClickedAddTask())
        .children(Icon(h, Plus, "size-4")),
    ),
    model.error !== null &&
      h.p.attr("role", "alert").class("px-3 py-1.5 text-[12px] text-destructive").children(model.error),
    h.div
      .class("min-h-0 flex-1 overflow-y-auto p-2", model.over && "bg-accent/30")
      .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
      .on("drop", ({ data }) => BacklogDrawerMessage.DroppedBelowRows(dragData(data)))
      .on("dragenter", BacklogDrawerMessage.DraggedIntoDrawer())
      .on("dragleave", BacklogDrawerMessage.DraggedOutOfDrawer())
      .children(
        all.length === 0 &&
          !model.over &&
          h.p
            .class("px-2 py-6 text-center text-[12px] text-muted-foreground")
            .children("Nothing in the backlog. Drop a task here to unplan it."),
        all.length > 0 &&
          visible.length === 0 &&
          !model.over &&
          BacklogNoMatch(h, {
            query: model.query,
            view,
            onCreate: (title) => BacklogDrawerMessage.ClickedCreateFromSearch({ title }),
            creating: model.searchCreate._tag === "Creating",
            onClearFilters: BacklogDrawerMessage.ClickedClearFilters(),
            className: "py-6",
          }),
        visible.map((task) => {
          const key = keys.get(task.id);
          return h.div
            .key(task.id)
            .class("pb-1")
            .draggable({ [TASK_TYPE]: task.id }, { effectAllowed: "move" })
            .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
            .on("drop", ({ data, y, height }) =>
              BacklogDrawerMessage.DroppedOnRow({ ...dragData(data), onTaskId: task.id, lowerHalf: y > height / 2 }),
            )
            // A row is a drop target of its own: the drag leaves the list for it, but is still over the drawer.
            .on("dragenter", BacklogDrawerMessage.DraggedIntoDrawer())
            .on("dragleave", BacklogDrawerMessage.DraggedOutOfDrawer())
            .children(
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
            );
        }),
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
 * The backlog beside the current view: search and filter it, drag a task
 * onto a board to plan it, back here to unplan it, or within it to reorder
 * it (in manual order); a click opens the task, a right click its menu.
 */
export const BacklogDrawerNoDeps = BacklogDrawerDef.make({
  init: () => ({ query: "", creating: false, over: false, error: null, searchCreate: IDLE_SEARCH_CREATE }),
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
      const { visible } = tasksOf($.queries, $.props.view, $.model.query);
      const target: DrawerTarget = { _tag: "Row", taskId: onTaskId, lowerHalf };
      return $.evolve({ over: false, error: null }).run(
        ...dropCommands(
          drawerDrop(visible, taskId, from, target, $.props.view.sort),
          taskId,
          AsyncResult.getOrElse($.queries.now, () => 0),
        ),
      );
    },
    DroppedBelowRows: ($, { taskId, from }) => {
      const { visible } = tasksOf($.queries, $.props.view, $.model.query);
      return $.evolve({ over: false, error: null }).run(
        ...dropCommands(
          drawerDrop(visible, taskId, from, { _tag: "End" }, $.props.view.sort),
          taskId,
          AsyncResult.getOrElse($.queries.now, () => 0),
        ),
      );
    },
    DraggedIntoDrawer: ($) => $.evolve({ over: true }),
    DraggedOutOfDrawer: ($) => $.evolve({ over: false }),
    FailedMove: ($, { reason }) => $.evolve({ error: refusalText(reason, MOVE_REFUSED) }),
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
