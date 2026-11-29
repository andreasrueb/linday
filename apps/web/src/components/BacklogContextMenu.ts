import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import type * as View from "@effect/ui/View";
import { ContextMenu } from "@effect/ui-kit/ContextMenu";
import { Menu } from "@effect/ui-kit/Menu";
import type { WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type PlannedDay, TaskSummary } from "@/data/Reads";
import { estimateOptionsOn } from "@/lib/estimates";
import { taskBadge } from "@/lib/badge";
import { formatDay, formatShortDate } from "@/lib/format";
import { highlight } from "@/lib/palette";
import { addDays } from "@/lib/time";
import { GetWorkSchedules } from "../io/schedule";
import { GetLabels, GetPlannedDays, RunCommand, runIgnoringRefusal } from "../io/tasks";
import { CONTEXT } from "../ui/ContextMenu";
import { Icon } from "../ui/Icon";
import { Triangle } from "../ui/icons";
import { LabelBadge } from "./LabelBadge";
import { StatusBadge } from "./StatusBadge";
import { MenuContent, MenuItem, MenuSeparator, MenuSubTrigger } from "../ui/Menu";
import { toggled } from "@/lib/utils";

const Submenu = Schema.Literals(["labels", "estimate", "plan"]);
type Submenu = typeof Submenu.Type;

/** The value of the "No Label" item; label ids are uuids. */
const NO_LABEL_ITEM = "none";

export const BacklogContextMenuMessage = UiSchema.TaggedEnum({
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  RequestedOpenSubmenu: { submenu: Submenu },
  RequestedCloseSubmenu: { submenu: Submenu },
  PickedAction: { value: Schema.String },
  PickedLabel: { value: Schema.String },
  PickedEstimate: { value: Schema.String },
  PickedPlanDay: { value: Schema.String },
  ClickedRow: {},
});
export type BacklogContextMenuMessage = typeof BacklogContextMenuMessage.Type;

/** `Clicked`: the row was clicked, to open the task. */
export const BacklogContextMenuEvents = UiSchema.TaggedEnum({ Clicked: {} });

const BacklogContextMenuProps = Schema.Struct({
  task: TaskSummary,
  today: Schema.String,
  /** The task's Linear key, if it mirrors an issue. */
  linearKey: Schema.NullOr(Schema.String),
  /** The search text, marked in the key and title. */
  query: Schema.String,
  /** The estimate as shown ("2h"), if any. */
  estimate: Schema.NullOr(Schema.String),
  /** A card in the drawer, or a full-width row of the backlog list with its status, labels and created date. */
  look: Schema.Literals(["card", "row"]),
});

const BacklogContextMenuDef = Html.component({
  name: "BacklogContextMenu",
  props: BacklogContextMenuProps,
  model: Schema.Struct({ open: Schema.Boolean, submenu: Schema.NullOr(Submenu) }),
  message: BacklogContextMenuMessage,
  events: BacklogContextMenuEvents,
  // Read only while the menu is open: a backlog has one of these per task.
  queries: {
    labels: { query: GetLabels, args: ({ model }) => (model.open ? {} : undefined) },
    plannedDays: { query: GetPlannedDays, args: ({ model, props }) => (model.open ? { from: props.today } : undefined) },
    schedules: { query: GetWorkSchedules, args: ({ model }) => (model.open ? {} : undefined) },
  },
  restore: false,
});

/** `text` with the words of the search marked. */
const Highlighted = (h: Html.H<BacklogContextMenuMessage>, text: string, query: string) =>
  highlight(text, query).map((part, i) =>
    part.match
      ? h.mark.key(String(i)).class("rounded-[2px] bg-primary/15 text-inherit").children(part.text)
      : h.text(part.text),
  );

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

interface Choices {
  readonly labels: ReadonlyArray<{ readonly id: string; readonly name: string; readonly color: string }>;
  readonly estimates: ReadonlyArray<{ readonly label: string; readonly value: number | null }>;
  readonly days: ReadonlyArray<string>;
}

/** What the submenus offer: every label, the estimates, and today, tomorrow and any later day with plans. */
const choicesOf = (
  queries: {
    readonly labels: AsyncResult.AsyncResult<Choices["labels"], unknown>;
    readonly plannedDays: AsyncResult.AsyncResult<ReadonlyArray<PlannedDay>, unknown>;
    readonly schedules: AsyncResult.AsyncResult<ReadonlyArray<WorkSchedule>, unknown>;
  },
  today: string,
): Choices => ({
  labels: AsyncResult.getOrElse(queries.labels, () => []),
  estimates: estimateOptionsOn(AsyncResult.getOrElse(queries.schedules, () => NO_VERSIONS), today),
  days: [
    ...new Set([
      today,
      addDays(today, 1),
      ...AsyncResult.getOrElse(queries.plannedDays, () => []).map((planned) => planned.day),
    ]),
  ].sort((a, b) => a.localeCompare(b)),
});

const submenuEvents = (submenu: Submenu, picked: (value: string) => BacklogContextMenuMessage) => ({
  RequestedOpen: () => BacklogContextMenuMessage.RequestedOpenSubmenu({ submenu }),
  RequestedClose: () => BacklogContextMenuMessage.RequestedCloseSubmenu({ submenu }),
  Picked: ({ value }: { readonly value: string }) => picked(value),
  Highlighted: () => undefined,
  RequestedQuery: () => undefined,
  Settled: () => undefined,
});

type ContextMenuParts = Parameters<Parameters<typeof ContextMenu>[1]["view"]>[0];

/** The three submenus, typed as plain content: inferred, their element types nest too deep for the compiler. */
const submenus = (
  h: Html.H<BacklogContextMenuMessage>,
  contextMenu: ContextMenuParts,
  model: { readonly submenu: Submenu | null },
  task: TaskSummary,
  today: string,
  { labels, estimates, days }: Choices,
): ReadonlyArray<View.Content<BacklogContextMenuMessage>> => {
  const assigned = task.labels.map((label) => label.id);
  const square = "mr-2 inline-block h-3 w-3 shrink-0 rounded-sm border";
  return [
    Menu(h, {
              key: "labels",
              props: {
                open: model.submenu === "labels",
                parentItem: "labels",
                items: [
                  { value: NO_LABEL_ITEM, label: "No Label" },
                  ...labels.map((label) => ({ value: label.id, label: label.name })),
                ],
              },
              onEmit: submenuEvents("labels", (value) => BacklogContextMenuMessage.PickedLabel({ value })),
              view: (submenu) =>
                h.div(
                  MenuSubTrigger(h, contextMenu, submenu, "labels", { classes: CONTEXT, children: ["Set Label"] }),
                  MenuContent(h, submenu, {
                    classes: CONTEXT,
                    className: "w-48",
                    children: [
                      MenuItem(h, submenu, NO_LABEL_ITEM, { classes: CONTEXT }).children(
                        h.span.class(square, "border-muted-foreground/40"),
                        "No Label",
                      ),
                      ...labels.map((label) =>
                        MenuItem(h, submenu, label.id, { classes: CONTEXT }).children(
                          h.span.class(square).style({
                            backgroundColor: assigned.includes(label.id) ? label.color : "transparent",
                            borderColor: label.color,
                          }),
                          label.name,
                        ),
                      ),
                    ],
                  }),
                ),
            }),
    Menu(h, {
              key: "estimate",
              props: {
                open: model.submenu === "estimate",
                parentItem: "estimate",
                items: estimates.map((option) => ({ value: option.label, label: option.label })),
              },
              onEmit: submenuEvents("estimate", (value) => BacklogContextMenuMessage.PickedEstimate({ value })),
              view: (submenu) =>
                h.div(
                  MenuSubTrigger(h, contextMenu, submenu, "estimate", { classes: CONTEXT, children: ["Set Estimate"] }),
                  MenuContent(h, submenu, {
                    classes: CONTEXT,
                    children: estimates.map((option) =>
                      MenuItem(h, submenu, option.label, { classes: CONTEXT }).children(
                        option.label,
                        option.value === task.estimateMinutes ? " *" : "",
                      ),
                    ),
                  }),
                ),
            }),
    Menu(h, {
              key: "plan",
              props: {
                open: model.submenu === "plan",
                parentItem: "plan",
                items: days.map((day) => ({ value: day, label: formatDay(day, today) })),
              },
              onEmit: submenuEvents("plan", (value) => BacklogContextMenuMessage.PickedPlanDay({ value })),
              view: (submenu) =>
                h.div(
                  MenuSubTrigger(h, contextMenu, submenu, "plan", { classes: CONTEXT, children: ["Plan for"] }),
                  MenuContent(h, submenu, {
                    classes: CONTEXT,
                    children: days.map((day) =>
                      MenuItem(h, submenu, day, { classes: CONTEXT }).children(formatDay(day, today)),
                    ),
                  }),
                ),
            })
  ];
};

type RowProps = typeof BacklogContextMenuProps.Type;

/** What the drawer's card shows: the key, the title and the estimate. */
const cardLook = (h: Html.H<BacklogContextMenuMessage>, props: RowProps): View.Children<BacklogContextMenuMessage, never> => [
  props.linearKey !== null &&
    h.span
      .class("shrink-0 font-mono text-[10px] text-muted-foreground")
      .children(Highlighted(h, props.linearKey, props.query)),
  h.span.class("min-w-0 flex-1 truncate").children(Highlighted(h, props.task.title, props.query)),
  props.estimate !== null && h.span.class("shrink-0 text-[11px] text-muted-foreground").children(props.estimate),
];

/** What a row of the backlog list shows (`BacklogRow`): status, key, title, labels, estimate and created date. */
const rowLook = (h: Html.H<BacklogContextMenuMessage>, props: RowProps): View.Children<BacklogContextMenuMessage, never> => {
  const { task, linearKey, query, estimate } = props;
  return [
    StatusBadge(h, taskBadge(task.status, task.runningSinceMs !== null), { size: 14 }),
    linearKey !== null &&
      h.span.class("shrink-0 font-mono text-[11px] text-muted-foreground").children(Highlighted(h, linearKey, query)),
    h.span.class("min-w-0 flex-1 truncate font-medium text-foreground").children(Highlighted(h, task.title, query)),
    h.div.class("flex shrink-0 items-center gap-2").children(
      task.labels.length > 0 &&
        h.div.class("flex items-center gap-1").children(task.labels.map((label) => LabelBadge(h, label).key(label.id))),
      estimate !== null &&
        h.span
          .class("inline-flex items-center gap-0.5 text-[11px] text-muted-foreground")
          .children(Icon(h, Triangle, "h-3 w-3"), estimate),
      h.span.class("w-14 text-right text-[11px] text-muted-foreground/60").children(formatShortDate(task.createdAtMs)),
    ),
  ];
};

const CARD_CLASS =
  "flex cursor-pointer items-baseline gap-2 rounded-md border bg-card px-2 py-1.5 text-[12px] hover:border-foreground/20";
const ROW_CLASS =
  "group flex h-10 cursor-pointer items-center gap-3 border-b border-border/50 px-3 text-[13px] transition-colors hover:bg-accent/40";

const backlogContextMenuView = BacklogContextMenuDef.view((h, model) => {
  const { task, today } = h.props;

  return ContextMenu(h, {
    key: "menu",
    props: {
      open: model.open,
      items: [
        { value: "labels", label: "Set Label" },
        { value: "estimate", label: "Set Estimate" },
        { value: "plan", label: "Plan for" },
        { value: "delete", label: "Delete" },
      ],
    },
    onEmit: {
      RequestedOpen: () => BacklogContextMenuMessage.RequestedOpenMenu(),
      RequestedClose: () => BacklogContextMenuMessage.RequestedCloseMenu(),
      Picked: ({ value }) => BacklogContextMenuMessage.PickedAction({ value }),
      Highlighted: () => undefined,
      Settled: () => undefined,
    },
    view: (contextMenu) =>
      h.div(
        contextMenu
          .trigger(h.div.class(h.props.look === "row" ? ROW_CLASS : CARD_CLASS))
          .on("click", BacklogContextMenuMessage.ClickedRow())
          .children(h.props.look === "row" ? rowLook(h, h.props) : cardLook(h, h.props)),
        // Built only while open: the choices are worked out then.
        contextMenu.mounted &&
          MenuContent(h, contextMenu, {
            classes: CONTEXT,
            className: "w-52",
            children: [
              ...submenus(h, contextMenu, model, task, today, choicesOf(h.queries, today)),
              MenuSeparator(h, contextMenu, CONTEXT),
              MenuItem(h, contextMenu, "delete", {
                classes: CONTEXT,
                className: "text-destructive data-highlighted:text-destructive",
              }).children("Delete"),
            ],
          }),
      ),
  });
});

/**
 * A backlog task with its context menu (right click): Set Label, Set
 * Estimate and Plan for as submenus, and Delete. A click asks to open the
 * task. Drawn as the drawer's card (key, title and estimate) or the backlog
 * list's row (`BacklogRow`: status, key, title, labels, estimate, created
 * date), the search marked. The row is drawn here, not passed in a slot:
 * with a slot the component's type nests too deep for the compiler.
 */
const BacklogContextMenuNoDeps = BacklogContextMenuDef.make({
  init: () => ({ open: false, submenu: null }),
  update: {
    RequestedOpenMenu: ($) => $.evolve({ open: true }),
    RequestedCloseMenu: ($) => $.evolve({ open: false, submenu: null }),
    RequestedOpenSubmenu: ($, { submenu }) => $.evolve({ submenu }),
    RequestedCloseSubmenu: ($, { submenu }) => $.evolve({ submenu: (open) => (open === submenu ? null : open) }),
    PickedAction: ($, { value }) =>
      value === "delete" ? $.run(runIgnoringRefusal({ _tag: "DeleteTask", taskId: $.props.task.id })) : $.model,
    PickedLabel: ($, { value }) => {
      const assigned = $.props.task.labels.map((label) => label.id);
      const labelIds = value === NO_LABEL_ITEM ? [] : toggled(assigned, value);
      return $.run(runIgnoringRefusal({ _tag: "SetLabels", taskId: $.props.task.id, labelIds }));
    },
    PickedEstimate: ($, { value }) => {
      const option = choicesOf($.queries, $.props.today).estimates.find((o) => o.label === value);
      return option === undefined
        ? $.model
        : $.run(runIgnoringRefusal({ _tag: "UpdateTask", taskId: $.props.task.id, estimateMinutes: option.value }));
    },
    PickedPlanDay: ($, { value }) => $.run(runIgnoringRefusal({ _tag: "Plan", taskId: $.props.task.id, day: value })),
    ClickedRow: ($) => $.emit(BacklogContextMenuEvents.Clicked()),
  },
  view: backlogContextMenuView,
});

export const BacklogContextMenu = BacklogContextMenuNoDeps.pipe(
  Component.provide([GetLabels.layer, GetPlannedDays.layer, GetWorkSchedules.layer, RunCommand.layer]),
);
