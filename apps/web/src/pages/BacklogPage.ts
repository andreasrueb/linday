import * as Component from "@effect/ui/Component";
import * as Head from "@effect/ui/Head";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { type Label, type WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { TaskSummary } from "@/data/Reads";
import {
  BacklogView,
  filterCount,
  groupByLabel,
  IDLE_SEARCH_CREATE,
  type LabelGroup,
  labelChoices,
  SearchCreate,
  visibleTasks,
  withoutFilters,
} from "@/lib/backlogView";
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
import { cn, toggled } from "@/lib/utils";
import { type ListTarget, listDrop, listGap, TASK_TYPE } from "../board/drop";
import { BacklogContextMenu } from "../components/BacklogContextMenu";
import { BacklogFilterBar } from "../components/BacklogFilterBar";
import { BacklogNoMatch } from "../components/BacklogNoMatch";
import { CreateTaskDialog } from "../components/CreateTaskDialog";
import { GetLinearKeys } from "../io/linear";
import { GetWorkSchedules } from "../io/schedule";
import { CreateTask, createFromSearch, createSubmitted, GetBacklog, GetLabels, reportRefusal, RunCommands } from "../io/tasks";
import { openTask } from "../app/routes";
import { Icon } from "../ui/Icon";
import { ChevronRight, Plus } from "../ui/icons";
import { MOVE_REFUSED, refusalText } from "@/lib/refusals";
import { DropGap } from "../ui/DropGap";
import { Placeholder } from "../ui/Placeholder";

/** The one group of an ungrouped list: every task shown, in the view's order. */
const ALL = "backlog";

export const BacklogPageMessage = UiSchema.TaggedEnum({
  RequestedQuery: { query: Schema.String },
  RequestedViewFromFilterBar: { view: BacklogView },
  ClickedToggleGroup: { groupId: Schema.String },
  /** A group's "Add task": the new task gets the group's label. */
  ClickedAddTask: { labelId: Schema.NullOr(Schema.String) },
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
    groupId: Schema.String,
    onTaskId: Schema.String,
    lowerHalf: Schema.Boolean,
  },
  DroppedOnGroup: { taskId: Schema.String, groupId: Schema.String },
  /** Into a group's free space, below its `count` rows. */
  DraggedIntoGroup: { groupId: Schema.String, count: Schema.Number },
  DraggedIntoRow: { groupId: Schema.String, index: Schema.Number },
  DraggedOverRow: { groupId: Schema.String, index: Schema.Number, lowerHalf: Schema.Boolean },
  DraggedOutOfGroup: { groupId: Schema.String },
  StartedDraggingRow: { taskId: Schema.String, groupId: Schema.String },
  EndedDraggingRow: {},
  ChangedBacklog: {},
  FailedMove: { reason: Schema.String },
});
export type BacklogPageMessage = typeof BacklogPageMessage.Type;

/** `RequestedView`: the sort, grouping or filters changed; the root keeps them, shared with the drawer. */
const BacklogPageEvents = UiSchema.TaggedEnum({ RequestedView: { view: BacklogView } });

const BacklogPageDef = Html.component({
  name: "BacklogPage",
  props: Schema.Struct({
    today: Schema.String,
    view: BacklogView,
    /** Offer to create tasks (the header's and groups' "+", a search's "Create"): not while Linear is connected (`createsTasks`). */
    canCreate: Schema.Boolean,
  }),
  model: Schema.Struct({
    /** The search text, for as long as the page is shown. */
    query: Schema.String,
    /** The groups folded away, by id. */
    collapsed: Schema.Array(Schema.String),
    /** The "New task" dialog while open, with the label of the group it was opened from. */
    creating: Schema.NullOr(Schema.Struct({ labelId: Schema.NullOr(Schema.String) })),
    /** A drag over the groups: the group lit, where the row would land, the row dragged. */
    drag: DragState,
    /** Why the last move was refused. */
    error: Schema.NullOr(Schema.String),
    searchCreate: SearchCreate,
  }),
  message: BacklogPageMessage,
  events: BacklogPageEvents,
  queries: {
    backlog: {
      query: GetBacklog,
      args: ({ props }) => ({ today: props.today }),
      onChange: () => BacklogPageMessage.ChangedBacklog(),
    },
    keys: { query: GetLinearKeys, args: () => ({}) },
    labels: { query: GetLabels, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
  },
  restore: (model) => ({ ...model, creating: null, drag: NO_DRAG, error: null, searchCreate: IDLE_SEARCH_CREATE }),
});

const NO_TASKS: ReadonlyArray<TaskSummary> = [];
const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_LABELS: ReadonlyArray<Label> = [];
const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/**
 * The backlog's tasks, the ones the search and filters show, and the groups
 * they are shown in: by first label (the empty "no label" group stays as a
 * drop target unless a search or filter hides tasks), or one group of all.
 */
const listOf = (
  queries: {
    readonly backlog: AsyncResult.AsyncResult<ReadonlyArray<TaskSummary>, never>;
    readonly keys: AsyncResult.AsyncResult<ReadonlyMap<string, string>, never>;
  },
  view: BacklogView,
  query: string,
) => {
  const all = AsyncResult.getOrElse(queries.backlog, () => NO_TASKS);
  const keys = AsyncResult.getOrElse(queries.keys, () => NO_KEYS);
  const visible = visibleTasks(all, keys, view, query);
  const narrowed = query.trim() !== "" || filterCount(view) > 0;
  const groups: ReadonlyArray<LabelGroup> = view.grouped
    ? groupByLabel(visible, !narrowed)
    : [{ id: ALL, label: null, tasks: visible }];
  return { all, keys, visible, groups };
};

type Draw = Html.H<BacklogPageMessage>;

const GroupHeader = (
  h: Draw,
  options: { readonly group: LabelGroup; readonly collapsed: boolean; readonly canCreate: boolean },
) => {
  const { group, collapsed, canCreate } = options;
  const { label } = group;
  const name = label?.name ?? "No Label";
  const control = "rounded p-0.5 text-muted-foreground hover:bg-accent/60 hover:text-foreground";
  return h.div.class("group/header flex h-9 items-center gap-1.5 bg-muted/30 px-2").children(
    h.button
      .attrs({
        type: "button",
        "aria-label": `${collapsed ? "Expand" : "Collapse"} ${name}`,
        "aria-expanded": collapsed ? "false" : "true",
      })
      .class(control)
      .on("click", BacklogPageMessage.ClickedToggleGroup({ groupId: group.id }))
      .children(Icon(h, ChevronRight, cn("h-3.5 w-3.5 transition-transform", !collapsed && "rotate-90"))),
    label !== null
      ? h.div
          .class("flex items-center gap-1.5")
          .children(
            h.span.class("inline-block h-2.5 w-2.5 shrink-0 rounded-full").style({ backgroundColor: label.color }),
            h.span.class("text-[13px] font-medium text-foreground").children(label.name),
          )
      : h.span.class("text-[13px] font-medium text-foreground").children(name),
    h.span.class("text-[11px] text-muted-foreground").children(String(group.tasks.length)),
    canCreate &&
      h.button
        .attrs({ type: "button", "aria-label": "Add task", title: `Add a task to ${name}` })
        // Shown on hover, and on focus: a keyboard reaches it too.
        .class(cn(control, "ml-auto opacity-0 transition-opacity group-hover/header:opacity-100 focus-visible:opacity-100"))
        .on("click", BacklogPageMessage.ClickedAddTask({ labelId: label?.id ?? null }))
        .children(Icon(h, Plus, "h-3.5 w-3.5")),
  );
};

const backlogPageView = BacklogPageDef.view((h, model) => {
  if (AsyncResult.isInitial(h.queries.backlog)) {
    return Placeholder(h, "Loading...");
  }
  const { today, view, canCreate } = h.props;
  const { all, keys, visible, groups } = listOf(h.queries, view, model.query);
  const workdayMinutes = workdayMinutesOn(
    AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS),
    today,
  );
  const choices = labelChoices(
    all,
    AsyncResult.getOrElse(h.queries.labels, () => NO_LABELS),
    view.labels,
  );

  const { drag } = model;
  const landing = pendingLanding(drag, idsIn(groups));
  const rows = (group: LabelGroup) => {
    const gap = listGap(drag, group, view.sort);
    return h.div
      .class(cn("min-h-[2px] transition-colors", drag.over === group.id && "bg-accent/30"))
      .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
      .on("drop", ({ data }) => BacklogPageMessage.DroppedOnGroup({ taskId: data[TASK_TYPE] ?? "", groupId: group.id }))
      .on("dragenter", BacklogPageMessage.DraggedIntoGroup({ groupId: group.id, count: group.tasks.length }))
      .on("dragleave", BacklogPageMessage.DraggedOutOfGroup({ groupId: group.id }))
      .children(
        group.tasks.map((task, index) =>
          h.div
            .key(task.id)
            .class(drag.source?.taskId === task.id && "drag-source", landing === task.id && "hidden")
            .draggable({ [TASK_TYPE]: task.id }, { effectAllowed: "move" })
            .on("dragstart", BacklogPageMessage.StartedDraggingRow({ taskId: task.id, groupId: group.id }))
            .on("dragend", BacklogPageMessage.EndedDraggingRow())
            .dropTarget({ accepts: [TASK_TYPE], dropEffect: "move" })
            .on("drop", ({ data, y, height }) =>
              BacklogPageMessage.DroppedOnRow({
                taskId: data[TASK_TYPE] ?? "",
                groupId: group.id,
                onTaskId: task.id,
                lowerHalf: y > height / 2,
              }),
            )
            .on("dragenter", BacklogPageMessage.DraggedIntoRow({ groupId: group.id, index }))
            .on("dragover", ({ y, height }) =>
              BacklogPageMessage.DraggedOverRow({ groupId: group.id, index, lowerHalf: y > height / 2 }),
            )
            .on("dragleave", BacklogPageMessage.DraggedOutOfGroup({ groupId: group.id }))
            .children(
              DropGap(h, { open: gap === index, animates: animates(drag), size: "row", at: task.id }),
              BacklogContextMenu(h, {
                key: task.id,
                props: {
                  task,
                  today,
                  linearKey: keys.get(task.id) ?? null,
                  query: model.query,
                  estimate: task.estimateMinutes === null ? null : formatEstimate(task.estimateMinutes, workdayMinutes),
                  look: "row",
                },
                onEmit: { Clicked: () => BacklogPageMessage.ClickedTask({ taskId: task.id }) },
              }),
            ),
        ),
        DropGap(h, { open: gap === group.tasks.length, animates: animates(drag), size: "row", at: "end" }),
      );
  };

  return h.div.class("flex h-full flex-col").children(
    h.div.class("flex items-center gap-3 border-b px-4 py-2").children(
      h.div
        .class("flex shrink-0 items-center gap-2")
        .children(
          h.h1.class("text-[13px] font-semibold text-foreground").children("Backlog"),
          h.span
            .class("text-[11px] tabular-nums text-muted-foreground")
            .children(visible.length === all.length ? String(all.length) : `${visible.length} of ${all.length}`),
        ),
      BacklogFilterBar(h, {
        props: {
          view,
          query: model.query,
          total: all.length,
          shown: visible.length,
          labels: choices.labels,
          noLabel: choices.noLabel,
          hasSources: keys.size > 0 || view.sources.length > 0,
          count: false,
          placeholder: "Search",
          grouping: true,
          side: "bottom",
          viewLabel: "View",
          className: "ml-auto w-full max-w-80",
        },
        onEmit: {
          RequestedQuery: ({ query }) => BacklogPageMessage.RequestedQuery({ query }),
          RequestedView: ({ view }) => BacklogPageMessage.RequestedViewFromFilterBar({ view }),
        },
      }),
      // Always shown, grouped or not: a group's own "+" appears only on hover or focus.
      canCreate &&
        h.button
          .attrs({ type: "button", "aria-label": "New task", title: "New task (C)" })
          .class("shrink-0 rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground")
          .on("click", BacklogPageMessage.ClickedAddTask({ labelId: null }))
          .children(Icon(h, Plus, "size-4")),
    ),
    model.error !== null &&
      h.p
        .attr("role", "alert")
        .class("border-b bg-destructive/10 px-4 py-1.5 text-[12px] text-destructive")
        .children(model.error),
    h.div.class("flex-1 overflow-y-auto").children(
      view.grouped
        ? groups.map((group) => {
            const collapsed = model.collapsed.includes(group.id);
            return h.div.key(group.id).children(GroupHeader(h, { group, collapsed, canCreate }), !collapsed && rows(group));
          })
        : groups.map((group) => h.div.key(group.id).children(rows(group))),
      all.length === 0 &&
        h.div
          .class("flex h-48 items-center justify-center text-[13px] text-muted-foreground")
          .children(
            canCreate
              ? "Nothing in the backlog. Add a task with + above, or press C."
              : "Nothing in the backlog. The issues assigned to you in Linear appear here after the next sync.",
          ),
      all.length > 0 &&
        visible.length === 0 &&
        BacklogNoMatch(h, {
          query: model.query,
          view,
          onCreate: canCreate ? (title) => BacklogPageMessage.ClickedCreateFromSearch({ title }) : null,
          creating: model.searchCreate._tag === "Creating",
          onClearFilters: BacklogPageMessage.ClickedClearFilters(),
          className: "h-48 justify-center text-[13px]",
        }),
    ),
    model.creating !== null &&
      CreateTaskDialog(h, {
        props: { today },
        onEmit: {
          Submitted: ({ title, description, estimateMinutes }) =>
            BacklogPageMessage.SubmittedCreateTask({ title, description, estimateMinutes }),
          RequestedClose: () => BacklogPageMessage.RequestedCloseCreateTask(),
        },
      }),
  );
});

/** The ids of each group's rows, by group id. */
const idsIn =
  (groups: ReadonlyArray<LabelGroup>) =>
  (groupId: string): ReadonlyArray<string> =>
    groups.find((group) => group.id === groupId)?.tasks.map((task) => task.id) ?? [];

/**
 * What a drop within the list runs, judged against the groups as shown (a
 * refusal says why above the list), and the drag after it, whose gap holds
 * until the list shows the row there.
 */
const judgeDrop = (
  $: {
    readonly props: { readonly view: BacklogView };
    readonly model: { readonly query: string; readonly drag: DragState };
    readonly queries: Parameters<typeof listOf>[0];
  },
  taskId: string,
  target: ListTarget,
) => {
  const { groups } = listOf($.queries, $.props.view, $.model.query);
  const commands = listDrop(groups, taskId, target, $.props.view.sort);
  if (commands.length === 0) return { drag: dropped($.model.drag), commands: [] };
  return {
    // A sorted list opened no gap.
    drag: $.props.view.sort === "manual" ? droppedOnGap($.model.drag, taskId, idsIn(groups)) : dropped($.model.drag),
    commands: [RunCommands.make({ commands }).pipe(reportRefusal((reason) => BacklogPageMessage.FailedMove({ reason })))],
  };
};

/**
 * The backlog as a list: searched, sorted and filtered with the drawer's bar,
 * in groups by first label that fold away, each with "Add task" for a task
 * with its label. Dragging a row reorders the backlog (manual order) and, into
 * another group, gives it that group's label. A click opens the task, a right
 * click its menu.
 */
export const BacklogPageNoDeps = BacklogPageDef.make({
  init: () => ({
    query: "",
    collapsed: [],
    creating: null,
    drag: NO_DRAG,
    error: null,
    searchCreate: IDLE_SEARCH_CREATE,
  }),
  update: {
    RequestedQuery: ($, { query }) => $.evolve({ query }),
    RequestedViewFromFilterBar: ($, { view }) => $.emit(BacklogPageEvents.RequestedView({ view })),
    ClickedToggleGroup: ($, { groupId }) => $.evolve({ collapsed: (collapsed) => toggled(collapsed, groupId) }),
    ClickedAddTask: ($, { labelId }) => $.evolve({ creating: { labelId } }),
    RequestedCloseCreateTask: ($) => $.evolve({ creating: null }),
    SubmittedCreateTask: ($, submitted) =>
      $.evolve({ creating: null }).run(createSubmitted(submitted, $.model.creating?.labelId ?? null)),
    ClickedCreateFromSearch: ($, { title }) =>
      // A second Create before the first is done would make the task twice.
      $.model.searchCreate._tag === "Creating"
        ? $.model
        : $.evolve({ searchCreate: { _tag: "Creating" } }).run(
            createFromSearch<BacklogPageMessage>(title, {
              succeeded: BacklogPageMessage.SucceededCreateFromSearch(),
              failed: BacklogPageMessage.FailedCreateFromSearch(),
            }),
          ),
    SucceededCreateFromSearch: ($) => $.evolve({ query: "", searchCreate: IDLE_SEARCH_CREATE }),
    FailedCreateFromSearch: ($) => $.evolve({ searchCreate: IDLE_SEARCH_CREATE }),
    ClickedClearFilters: ($) =>
      $.evolve({ query: "" }).emit(BacklogPageEvents.RequestedView({ view: withoutFilters($.props.view) })),
    ClickedTask: ($, { taskId }) => $.run(openTask(taskId)),
    DroppedOnRow: ($, { taskId, groupId, onTaskId, lowerHalf }) => {
      const { drag, commands } = judgeDrop($, taskId, { _tag: "Row", groupId, taskId: onTaskId, lowerHalf });
      return $.evolve({ drag, error: null }).run(...commands);
    },
    DroppedOnGroup: ($, { taskId, groupId }) => {
      const { drag, commands } = judgeDrop($, taskId, { _tag: "Group", groupId });
      return $.evolve({ drag, error: null }).run(...commands);
    },
    DraggedIntoGroup: ($, { groupId, count }) => $.evolve({ drag: (drag) => enteredList(drag, groupId, count) }),
    DraggedIntoRow: ($, { groupId, index }) => $.evolve({ drag: (drag) => enteredTask(drag, groupId, index) }),
    DraggedOverRow: ($, { groupId, index, lowerHalf }) => $.evolve({ drag: (drag) => overTask(drag, groupId, index, lowerHalf) }),
    DraggedOutOfGroup: ($, { groupId }) => $.evolve({ drag: (drag) => leftList(drag, groupId) }),
    StartedDraggingRow: ($, { taskId, groupId }) => $.evolve({ drag: (drag) => dragStarted(drag, taskId, groupId) }),
    EndedDraggingRow: ($) => $.evolve({ drag: dragEnded }),
    ChangedBacklog: ($) => {
      const { groups } = listOf($.queries, $.props.view, $.model.query);
      return $.evolve({ drag: (drag) => listsChanged(drag, idsIn(groups)) });
    },
    FailedMove: ($, { reason }) => $.evolve({ error: refusalText(reason, MOVE_REFUSED), drag: dropped }),
  },
  head: () => [Head.title("Backlog")],
  view: backlogPageView,
});

export const BacklogPage = BacklogPageNoDeps.pipe(
  Component.provide([
    GetBacklog.layer,
    GetLinearKeys.layer,
    GetLabels.layer,
    GetWorkSchedules.layer,
    CreateTask.layer,
    RunCommands.layer,
  ]),
);
