import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as Router from "@effect/ui/Router";
import * as UiSchema from "@effect/ui/UiSchema";
import type * as View from "@effect/ui/View";
import * as Html from "@effect/ui/html/Html";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as HtmlSubscription from "@effect/ui/html/HtmlSubscription";
import { Dialog } from "@effect/ui-kit/Dialog";
import {
  type Label,
  type Command as LindayCommand,
  type WorkSchedule,
} from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { LastWorked, PaletteTask, PlannedDay, RunningTimer } from "@/data/Reads";
import { estimateOptions } from "@/lib/estimates";
import { highlight } from "@/lib/palette";
import {
  closesOnEscape,
  initialPalette,
  type PaletteIntent,
  type PaletteModifiers,
  paletteShortcut,
  PaletteState,
  paletteUpdate,
  selectedIndex,
} from "@/lib/paletteState";
import { workdayMinutesOn } from "@/lib/schedule";
import { cn } from "@/lib/utils";
import { GetNow, ReadClock } from "../app/clock";
import { GetLinearKeys } from "../io/linear";
import { GetWorkSchedules } from "../io/schedule";
import {
  AddTimeEntry,
  CreateTask,
  GetLabels,
  GetLastWorked,
  GetPaletteTasks,
  GetRunningTimer,
  GetPlannedDays,
  RunCommands,
} from "../io/tasks";
import { continueOfferAt, timerOrOfferTick } from "../model/continueOffer";
import { memoLast } from "@/lib/memo";
import {
  type GoTo,
  type Hint,
  pageTask,
  type PaletteInput,
  type PaletteRow,
  paletteRows,
  type RowIconName,
} from "../model/paletteRows";
import { AppRoute, openTask } from "../app/routes";
import { PORTAL } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import * as Icons from "../ui/icons";
import { Kbd } from "../ui/Kbd";
import { StatusBadge } from "./StatusBadge";

const PLACEHOLDERS: Record<PaletteState["page"]["_tag"], string> = {
  root: "Search tasks or run a command…",
  create: "Task title…",
  task: "Filter actions…",
  plan: "Day, e.g. fri or 12.12",
  estimate: "Estimate, e.g. 45m",
  label: "Filter labels…",
  time: "Duration, e.g. 45m or 1h30",
};

const EMPTY: Record<PaletteState["page"]["_tag"], string> = {
  root: "No tasks yet. Type a title to create one.",
  create: "Type a title, then press ↵.",
  task: "No such action.",
  plan: "No such day. Try fri, tomorrow or 12.12.",
  estimate: "Type a duration, e.g. 45m, 1h30 or 1d.",
  label: "No labels. Create one on the task's page.",
  time: "Type how long you worked, e.g. 45m or 1h30. It ends now.",
};

/** The root page's text when a search finds nothing and no task can be created (Linear connected). */
const NO_MATCH = "No task matches. Tasks come from Linear.";

const CHIPS: Partial<Record<PaletteState["page"]["_tag"], string>> = {
  plan: "Plan for",
  estimate: "Estimate",
  label: "Label",
  time: "Add time",
};

const ROW_ICONS: Record<RowIconName, typeof Icons.Plus> = {
  ArrowUpRight: Icons.ArrowUpRight,
  BarChart3: Icons.BarChart3,
  CalendarDays: Icons.CalendarDays,
  Check: Icons.Check,
  Clock: Icons.Clock,
  Inbox: Icons.Inbox,
  List: Icons.List,
  Pause: Icons.Pause,
  Play: Icons.Play,
  Plus: Icons.Plus,
  RotateCcw: Icons.RotateCcw,
  Settings: Icons.Settings,
  Sun: Icons.Sun,
  Tag: Icons.Tag,
  Trash2: Icons.Trash2,
  Triangle: Icons.Triangle,
  Undo2: Icons.Undo2,
};

const GO_TO: Record<GoTo, AppRoute> = {
  Today: AppRoute.Today(),
  Planning: AppRoute.Planning(),
  Review: AppRoute.Review(),
  Backlog: AppRoute.Backlog(),
  Settings: AppRoute.Settings(),
};

/** The search field, focused as the palette opens, so the keys typed right after ⌘K or C land in it. */
const SearchField = Html.ref("PaletteSearch", "input");

/** The selected row, scrolled into view as the selection moves. */
const SelectedRow = Html.ref("PaletteSelectedRow", "div");

const NO_TASKS: ReadonlyArray<PaletteTask> = [];
const NO_KEYS: ReadonlyMap<string, string> = new Map();

const localZone = DateTime.zoneMakeLocal();
const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];
const NO_DAYS: ReadonlyArray<PlannedDay> = [];

// ---------------------------------------------------------------------------
// The body: what the open palette shows, drawn only while it is open, so
// each opening starts on its first page with nothing typed.
// ---------------------------------------------------------------------------

export const PaletteBodyMessage = UiSchema.TaggedEnum({
  Typed: { query: Schema.String },
  PressedKey: { key: Schema.String, meta: Schema.Boolean, shift: Schema.Boolean },
  HoveredRow: { index: Schema.Number },
  ClickedRow: { index: Schema.Number, meta: Schema.Boolean, shift: Schema.Boolean },
  Succeeded: {},
  SucceededAndClose: {},
  SucceededDelete: { taskId: Schema.String },
  Created: { title: Schema.String, planned: Schema.Boolean },
  Failed: { reason: Schema.NullOr(Schema.String) },
  CompletedReadClockForTime: { taskId: Schema.String, minutes: Schema.Number, nowMs: Schema.Number },
  Scrolled: {},
  FocusedSearch: {},
});
export type PaletteBodyMessage = typeof PaletteBodyMessage.Type;

/** `Close`: the palette is done. `RequestedToggleBacklog`: "Toggle backlog drawer" (the root owns the drawer). */
export const PaletteBodyEvents = UiSchema.TaggedEnum({ Close: {}, RequestedToggleBacklog: {} });

const BodyProps = Schema.Struct({
  opened: Schema.Literals(["search", "create"]),
  today: Schema.String,
  route: AppRoute,
  /** Offer to create tasks: not while Linear is connected (`createsTasks`). */
  canCreate: Schema.Boolean,
});
type BodyProps = typeof BodyProps.Type;

const BodyModel = Schema.Struct({ palette: PaletteState });
type BodyModel = typeof BodyModel.Type;

const PaletteBodyDef = Html.component({
  name: "PaletteBody",
  props: BodyProps,
  model: BodyModel,
  message: PaletteBodyMessage,
  events: PaletteBodyEvents,
  queries: {
    tasks: { query: GetPaletteTasks, args: ({ props }) => ({ today: props.today }) },
    keys: { query: GetLinearKeys, args: () => ({}) },
    labels: { query: GetLabels, args: () => ({}) },
    plannedDays: { query: GetPlannedDays, args: ({ props }) => ({ from: props.today }) },
    running: { query: GetRunningTimer, args: () => ({}) },
    lastWorked: { query: GetLastWorked, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    /** The time running work and the continue offer are shown at; until it is read, neither shows. */
    now: {
      query: GetNow,
      args: ({ queries }) => timerOrOfferTick(queries.lastWorked, queries.running),
    },
  },
});

interface BodyQueries {
  readonly tasks: AsyncResult.AsyncResult<ReadonlyArray<PaletteTask>, unknown>;
  readonly keys: AsyncResult.AsyncResult<ReadonlyMap<string, string>, unknown>;
  readonly labels: AsyncResult.AsyncResult<ReadonlyArray<Label>, unknown>;
  readonly plannedDays: AsyncResult.AsyncResult<ReadonlyArray<PlannedDay>, unknown>;
  readonly running: AsyncResult.AsyncResult<RunningTimer | null, unknown>;
  readonly lastWorked: AsyncResult.AsyncResult<LastWorked | null, unknown>;
  readonly schedules: AsyncResult.AsyncResult<ReadonlyArray<WorkSchedule>, unknown>;
  readonly now: AsyncResult.AsyncResult<number, unknown>;
}

/** What the rows are built from: the queries, the palette's page and text, and the page shown. */
const inputOf = (props: BodyProps, state: PaletteInput["state"], queries: BodyQueries): PaletteInput => {
  const keys = AsyncResult.getOrElse(queries.keys, () => NO_KEYS);
  const running = AsyncResult.getOrElse(queries.running, () => null);
  const nowMs = AsyncResult.getOrElse(queries.now, () => null);
  const workdayMinutes = workdayMinutesOn(AsyncResult.getOrElse(queries.schedules, () => NO_VERSIONS), props.today);
  return {
    state,
    today: props.today,
    tasks: AsyncResult.getOrElse(queries.tasks, () => NO_TASKS),
    // Until the tasks are read, a typed title would only find "Create task": Enter must not create a duplicate.
    loaded: !AsyncResult.isInitial(queries.tasks),
    keys,
    labels: AsyncResult.getOrElse(queries.labels, () => []),
    days: AsyncResult.getOrElse(queries.plannedDays, () => NO_DAYS),
    running,
    nowMs,
    zone: localZone,
    offer: continueOfferAt(queries.lastWorked, queries.running, keys, nowMs),
    estimateOptions: estimateOptions(workdayMinutes),
    workdayMinutes,
    onBacklog: props.route._tag === "Backlog",
    shownTaskId: props.route._tag === "Task" ? props.route.params.id : null,
    canCreate: props.canCreate,
  };
};

/** The rows, built again only when what they show changes: not for a hover or a key that moves the selection. */
const cachedRows = memoLast(
  (
    props: BodyProps,
    page: PaletteState["page"],
    query: string,
    armed: string | null,
    tasks: BodyQueries["tasks"],
    keys: BodyQueries["keys"],
    labels: BodyQueries["labels"],
    plannedDays: BodyQueries["plannedDays"],
    running: BodyQueries["running"],
    lastWorked: BodyQueries["lastWorked"],
    schedules: BodyQueries["schedules"],
    now: BodyQueries["now"],
  ) =>
    paletteRows(
      inputOf(props, { page, query, armed }, { tasks, keys, labels, plannedDays, running, lastWorked, schedules, now }),
    ),
);

const rowsOf = (props: BodyProps, { palette }: BodyModel, q: BodyQueries): ReadonlyArray<PaletteRow> =>
  cachedRows(
    props,
    palette.page,
    palette.query,
    palette.armed,
    q.tasks,
    q.keys,
    q.labels,
    q.plannedDays,
    q.running,
    q.lastWorked,
    q.schedules,
    q.now,
  );

const scrollToSelected = HtmlCommand.scrollIntoView(SelectedRow, () => PaletteBodyMessage.Scrolled(), {
  block: "nearest",
});

/** A write's outcome: a refusal stays in the palette with its reason. */
const settled = <A>(onSuccess: (value: A) => PaletteBodyMessage) =>
  Command.match({
    onSuccess,
    onFailure: (rejected: { readonly reason: { readonly _tag: string } }) =>
      PaletteBodyMessage.Failed({ reason: rejected.reason._tag }),
  });

const execute = (commands: ReadonlyArray<LindayCommand>, stay: boolean) =>
  RunCommands.make({ commands }).pipe(
    settled(() => (stay ? PaletteBodyMessage.Succeeded() : PaletteBodyMessage.SucceededAndClose())),
  );

const push = (route: AppRoute) => Router.push(AppRoute, route).pipe(Command.asNoop);

/** Applies `paletteUpdate` to the Model. */
const step = (model: BodyModel, event: Parameters<typeof paletteUpdate>[1]) => {
  const next = paletteUpdate(model.palette, event);
  return { model: { ...model, palette: next.state }, intent: next.intent };
};

type BodyUpdate = Component.Update<
  BodyModel,
  PaletteBodyMessage,
  typeof PaletteBodyEvents.Type,
  BodyProps,
  // The queries' type, which this helper does not read.
  any,
  // Any message.
  any
>;

/** Runs `row` as ↵ (with `modifiers`) or a click does; nothing while a task is being created. */
const runRow = ($: BodyUpdate, row: PaletteRow, modifiers: PaletteModifiers) => {
  if ($.model.palette.creating) return $.model;
  const action = row.action;
  switch (action._tag) {
    case "Task":
      return modifiers.meta || action.primary === null
        ? $.run(openTask(action.taskId)).emit(PaletteBodyEvents.Close())
        : $.run(execute([action.primary], false));
    case "Create": {
      const start = modifiers.meta && modifiers.shift;
      return $.set(step($.model, { _tag: "Creating" }).model).run(
        CreateTask.make({
          title: action.title,
          ...(modifiers.meta ? { day: $.props.today } : {}),
          ...(start ? { start: true } : {}),
        }).pipe(
          // Stays open for the next one, unless work on it has just begun.
          settled(() =>
            start
              ? PaletteBodyMessage.SucceededAndClose()
              : PaletteBodyMessage.Created({ title: action.title, planned: modifiers.meta }),
          ),
        ),
      );
    }
    case "Navigate":
      return $.set(step($.model, { _tag: "Navigated", page: action.page }).model);
    case "Go":
      return $.run(push(GO_TO[action.to])).emit(PaletteBodyEvents.Close());
    case "ToggleDrawer":
      return $.emit(PaletteBodyEvents.RequestedToggleBacklog(), PaletteBodyEvents.Close());
    case "Execute":
      return $.run(execute(action.commands, action.stay));
    case "Close":
      return $.emit(PaletteBodyEvents.Close());
    case "Delete":
      return action.armed
        ? $.run(
            RunCommands.make({ commands: [{ _tag: "DeleteTask", taskId: action.taskId }] }).pipe(
              settled(() => PaletteBodyMessage.SucceededDelete({ taskId: action.taskId })),
            ),
          )
        : $.set(step($.model, { _tag: "Armed", rowId: "delete" }).model);
    case "AddTime":
      return $.run(
        ReadClock.make().pipe(
          Command.map((nowMs) =>
            PaletteBodyMessage.CompletedReadClockForTime({ taskId: action.taskId, minutes: action.minutes, nowMs }),
          ),
        ),
      );
  }
};

/** `text` with the words of `query` in bold. */
const Marked = <M>(h: Html.H<M>, text: string, query: string): View.Children<M, never> =>
  highlight(text, query).map((part) => (part.match ? h.span.class("font-semibold").children(part.text) : part.text));

const RowIconView = (h: Html.H<PaletteBodyMessage>, row: PaletteRow) => {
  switch (row.icon._tag) {
    case "Status":
      return StatusBadge(h, row.icon.status);
    case "Icon":
      return Icon(h, ROW_ICONS[row.icon.name], "size-[15px]");
    case "Color":
      return h.span.class("size-[9px] rounded-full").style({ backgroundColor: row.icon.color });
  }
};

const RowLabelView = (h: Html.H<PaletteBodyMessage>, row: PaletteRow, query: string): View.Children<PaletteBodyMessage, never> => {
  switch (row.label._tag) {
    case "Text":
      return [row.label.text];
    case "Marked":
      return Marked(h, row.label.text, query);
    case "Create":
      return ["Create task ", h.span.class("font-semibold").children(`“${row.label.title}”`)];
  }
};

const RowView = (
  h: Html.H<PaletteBodyMessage>,
  options: { readonly row: PaletteRow; readonly index: number; readonly selected: boolean; readonly query: string },
) => {
  const { row, index, selected, query } = options;
  const option = h.div
    .attrs({ id: `palette-row-${index}`, role: "option", "aria-selected": selected ? "true" : "false" })
    .on("pointermove", PaletteBodyMessage.HoveredRow({ index }))
    .on("click", ({ meta, ctrl, shift }) => PaletteBodyMessage.ClickedRow({ index, meta: meta || ctrl, shift }))
    .class(
      cn(
        "flex h-[34px] cursor-default items-center gap-2.5 rounded-[7px] px-2",
        selected && "bg-accent",
        row.danger === true && "text-destructive",
      ),
    )
    .children(
      h.span
        .class(cn("grid size-4 shrink-0 place-items-center", row.danger !== true && "text-muted-foreground"))
        .children(RowIconView(h, row)),
      row.prefix !== undefined &&
        h.span.class("shrink-0 text-[12px] tabular-nums text-muted-foreground").children(Marked(h, row.prefix, query)),
      h.span.class("min-w-0 truncate").children(RowLabelView(h, row, query)),
      row.subject !== undefined &&
        h.span.class("min-w-0 max-w-56 truncate text-[12px] text-muted-foreground").children(row.subject),
      h.span.class("ml-auto flex shrink-0 items-center gap-2 text-[12px] tabular-nums text-muted-foreground").children(
        row.detail.map((detail) =>
          detail._tag === "Text"
            ? h.span.children(detail.text)
            : h.span
                .class("inline-flex items-center gap-1")
                .children(h.span.class("size-[7px] rounded-full").style({ backgroundColor: detail.color }), detail.name),
        ),
        row.checked === true && Icon(h, Icons.Check, "size-3.5 text-foreground").attr("aria-label", "current").attr("aria-hidden", "false"),
        (row.keys ?? []).map((key) => Kbd(h, key)),
        row.chevron === true && h.span.attr("aria-hidden", "true").children("›"),
      ),
    );
  return selected ? option.ref(SelectedRow) : option;
};

const paletteBodyView = PaletteBodyDef.view((h, model) => {
  const input = inputOf(h.props, model.palette, h.queries);
  const rows = rowsOf(h.props, model, h.queries);
  const { page, query, notice } = model.palette;
  const index = selectedIndex(model.palette, rows.length);
  const current = rows[index];
  const task = pageTask(input);
  const chips = [
    ...(task === undefined ? [] : [input.keys.get(task.id) ?? task.title]),
    ...(page._tag === "create" ? ["New task"] : []),
    ...(CHIPS[page._tag] === undefined ? [] : [CHIPS[page._tag]!]),
  ];
  const hints: ReadonlyArray<Hint> = [
    ...(current?.hints ?? []),
    ["esc", closesOnEscape(model.palette) ? "Close" : "Back"],
  ];
  const backspaceGoesBack = query === "" && page._tag !== "root";

  return h.div.children(
    h.div.class("flex h-[46px] items-center gap-2 border-b px-3.5").children(
      Icon(h, Icons.Search, "size-[15px] shrink-0 text-muted-foreground"),
      chips.map((chip) =>
        h.span
          .key(chip)
          .class(
            "max-w-56 shrink-0 truncate rounded-[5px] bg-primary/10 px-1.5 py-0.5 text-[12px] font-medium text-primary",
          )
          .children(chip),
      ),
      h.input
        .ref(SearchField)
        .attrs({
          role: "combobox",
          "aria-label": PLACEHOLDERS[page._tag],
          "aria-expanded": "true",
          "aria-controls": "palette-list",
          "aria-activedescendant": current === undefined ? undefined : `palette-row-${index}`,
          "aria-autocomplete": "list",
          autocomplete: "off",
          spellcheck: "false",
          placeholder: PLACEHOLDERS[page._tag],
        })
        .class(
          "min-w-0 flex-1 border-none bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/60",
        )
        .value(query)
        .on("input", ({ value }) => PaletteBodyMessage.Typed({ query: value }))
        .on(
          "keydown",
          ({ key, meta, ctrl, shift, composing }) => {
            if (composing) return undefined;
            const used =
              key === "ArrowDown" ||
              key === "ArrowUp" ||
              key === "Enter" ||
              key === "Tab" ||
              key === "Escape" ||
              (key === "Backspace" && backspaceGoesBack);
            return used ? PaletteBodyMessage.PressedKey({ key, meta: meta || ctrl, shift }) : undefined;
          },
          { preventDefault: true },
        ),
    ),
    h.div
      .attrs({ id: "palette-list", role: "listbox", "aria-label": "Results" })
      .class("max-h-[338px] overflow-y-auto px-1.5 pb-1.5 pt-1")
      .children(
        rows.length === 0 &&
          h.p
            .class("px-2 py-5 text-center text-muted-foreground")
            .children(
              !input.loaded && page._tag !== "create"
                ? "Loading…"
                : "taskId" in page && task === undefined
                  ? "This task no longer exists."
                  : page._tag === "root" && !h.props.canCreate
                    ? NO_MATCH
                    : EMPTY[page._tag],
            ),
        rows.map((row, i) =>
          h.div
            .key(row.id)
            .attr("role", "presentation")
            .children(
              row.section !== undefined &&
                row.section !== rows[i - 1]?.section &&
                h.div
                  .attr("role", "presentation")
                  .class("px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground")
                  .children(row.section),
              RowView(h, { row, index: i, selected: i === index, query }),
            ),
        ),
      ),
    h.div
      .class("flex h-[34px] items-center gap-3.5 border-t bg-muted/40 px-3 text-[11.5px] text-muted-foreground")
      .children(
        hints.map(([key, label]) =>
          h.span.key(key).class("inline-flex shrink-0 items-center gap-1.5").children(Kbd(h, key), label),
        ),
        h.span
          .attr("role", "status")
          .class(cn("ml-auto min-w-0 truncate", notice?.bad === true ? "text-destructive" : "text-foreground"))
          .children(notice?.text ?? ""),
      ),
  );
});

/** The palette's state after a write, and the close it may ask for. */
const afterIntent = ($: BodyUpdate, next: { readonly model: BodyModel; readonly intent: PaletteIntent }) =>
  next.intent._tag === "Close" ? $.set(next.model).emit(PaletteBodyEvents.Close()) : $.set(next.model);

export const PaletteBodyNoDeps = PaletteBodyDef.make({
  init: ($) =>
    $.set({ palette: initialPalette($.props.opened) }).run(
      HtmlCommand.focus(SearchField, () => PaletteBodyMessage.FocusedSearch()),
    ),
  update: {
    Typed: ($, { query }) => $.set(step($.model, { _tag: "Typed", query }).model).run(scrollToSelected),
    PressedKey: ($, { key, meta, shift }) => {
      const rows = rowsOf($.props, $.model, $.queries);
      const next = step($.model, { _tag: "Key", key, modifiers: { meta, shift }, composing: false, rows });
      if (next.intent._tag === "Run") {
        const row = rows[next.intent.index];
        return row === undefined ? $.set(next.model) : runRow($, row, next.intent.modifiers);
      }
      const moved = next.model.palette.selected !== $.model.palette.selected || next.model.palette.page !== $.model.palette.page;
      const done = afterIntent($, next);
      return moved ? done.run(scrollToSelected) : done;
    },
    HoveredRow: ($, { index }) => {
      const rows = rowsOf($.props, $.model, $.queries);
      return $.set(step($.model, { _tag: "Hovered", index, rows: rows.length }).model);
    },
    ClickedRow: ($, { index, meta, shift }) => {
      const row = rowsOf($.props, $.model, $.queries)[index];
      return row === undefined ? $.model : runRow($, row, { meta, shift });
    },
    Succeeded: ($) => $.set(step($.model, { _tag: "Succeeded" }).model),
    SucceededAndClose: ($) => $.set(step($.model, { _tag: "Succeeded" }).model).emit(PaletteBodyEvents.Close()),
    SucceededDelete: ($, { taskId }) => {
      const closed = $.emit(PaletteBodyEvents.Close());
      const route = $.props.route;
      return route._tag === "Task" && route.params.id === taskId ? closed.run(push(AppRoute.Today())) : closed;
    },
    Created: ($, { title, planned }) => $.set(step($.model, { _tag: "Created", title, planned }).model),
    Failed: ($, { reason }) => $.set(step($.model, { _tag: "Failed", reason: reason ?? undefined }).model),
    CompletedReadClockForTime: ($, { taskId, minutes, nowMs }) => {
      // Whole minutes, as a typed start and end would give.
      const endedAtMs = Math.floor(nowMs / 60_000) * 60_000;
      return $.run(
        AddTimeEntry.make({
          taskId,
          time: { _tag: "Interval", startedAtMs: endedAtMs - minutes * 60_000, endedAtMs },
        }).pipe(settled(() => PaletteBodyMessage.SucceededAndClose())),
      );
    },
    Scrolled: ($) => $.model,
    FocusedSearch: ($) => $.model,
  },
  view: paletteBodyView,
});

const PaletteBody = PaletteBodyNoDeps.pipe(
  Component.provide([
    GetPaletteTasks.layer,
    GetLinearKeys.layer,
    GetLabels.layer,
    GetPlannedDays.layer,
    GetRunningTimer.layer,
    GetNow.layer,
    GetLastWorked.layer,
    GetWorkSchedules.layer,
    RunCommands.layer,
    CreateTask.layer,
    AddTimeEntry.layer,
  ]),
);

// ---------------------------------------------------------------------------
// The palette: the dialog, opened by ⌘K and C.
// ---------------------------------------------------------------------------

const Mode = Schema.Literals(["closed", "search", "create"]);

export const CommandPaletteMessage = UiSchema.TaggedEnum({
  PressedToggle: {},
  PressedCreate: {},
  RequestedCloseDialog: { reason: Schema.String },
  ClosedBody: {},
  RequestedToggleBacklogFromBody: {},
});
export type CommandPaletteMessage = typeof CommandPaletteMessage.Type;

/** `RequestedToggleBacklog`: "Toggle backlog drawer" was run; the root owns the drawer. */
export const CommandPaletteEvents = UiSchema.TaggedEnum({ RequestedToggleBacklog: {} });

const CommandPaletteDef = Html.component({
  name: "CommandPalette",
  props: Schema.Struct({
    today: Schema.String,
    route: AppRoute,
    /** C and the create page: not while Linear is connected (`createsTasks`). */
    canCreate: Schema.Boolean,
  }),
  model: Schema.Struct({ mode: Mode }),
  message: CommandPaletteMessage,
  events: CommandPaletteEvents,
  // Read while closed too, so the tasks are there the moment it opens: keys typed right after ⌘K act on the task they name.
  queries: { tasks: { query: GetPaletteTasks, args: ({ props }) => ({ today: props.today }) } },
  restore: () => ({ mode: "closed" as const }),
});

const commandPaletteView = CommandPaletteDef.view((h, model) =>
  Dialog(h, {
    props: { open: model.mode !== "closed" },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: ({ reason }) => CommandPaletteMessage.RequestedCloseDialog({ reason }),
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog
        .portal(h.dialog.class(PORTAL))
        ?.children(
          dialog.backdrop(h.div.class("fixed inset-0 z-50 bg-black/20")),
          dialog
            .popup(
              h.div.class(
                "fixed left-1/2 top-[14vh] z-50 w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-black/10 bg-popover text-[13px] shadow-[0_16px_48px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.06)] outline-none",
              ),
            )
            .children(
              dialog.title(h.h2.class("sr-only")).children("Command palette"),
              model.mode !== "closed" &&
                PaletteBody(h, {
                  props: {
                    opened: model.mode,
                    today: h.props.today,
                    route: h.props.route,
                    canCreate: h.props.canCreate,
                  },
                  onEmit: {
                    Close: () => CommandPaletteMessage.ClosedBody(),
                    RequestedToggleBacklog: () => CommandPaletteMessage.RequestedToggleBacklogFromBody(),
                  },
                }),
            ),
        ) ?? h.text(""),
  }),
);

/**
 * The command palette. ⌘K (or Ctrl+K) opens it on the search and closes it
 * again, C on the title of a new task (not while Linear is connected),
 * unless typed into a field or with a dialog or menu open. Mounted once, by
 * the root.
 */
export const CommandPaletteNoDeps = CommandPaletteDef.make({
  init: () => ({ mode: "closed" as const }),
  update: {
    PressedToggle: ($) => $.evolve({ mode: (mode) => (mode === "closed" ? "search" : "closed") }),
    PressedCreate: ($) => ($.model.mode === "closed" ? $.evolve({ mode: "create" }) : $.model),
    // Escape goes back one page first: the body decides, and closes it on its first page.
    RequestedCloseDialog: ($, { reason }) => (reason === "escape-key" ? $.model : $.evolve({ mode: "closed" })),
    ClosedBody: ($) => $.evolve({ mode: "closed" }),
    RequestedToggleBacklogFromBody: ($) => $.emit(CommandPaletteEvents.RequestedToggleBacklog()),
  },
  subscriptions: ({ props }) => [
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, meta, ctrl, alt, shift, editable, modal }) => {
        const action = paletteShortcut(
          { key, metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift },
          // `modal`: behind a dialog, a menu or a popover (`HoldModal`).
          () => editable || modal,
        );
        return action === "toggle"
          ? CommandPaletteMessage.PressedToggle()
          : action === "create" && props.canCreate
            ? CommandPaletteMessage.PressedCreate()
            : undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: commandPaletteView,
});

export const CommandPalette = CommandPaletteNoDeps.pipe(Component.provide([GetPaletteTasks.layer]));
