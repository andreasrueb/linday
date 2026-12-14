import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Router from "effect/ui/Router";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import { runningMs } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { desktop } from "@/lib/desktop";
import { formatMinutes, formatMs } from "@/lib/format";
import { GetNow } from "../app/clock";
import { GetLinearKeys } from "../io/linear";
import {
  CreateTask,
  createSubmitted,
  GetBacklogCount,
  GetLastWorked,
  GetRunningTimer,
  RunCommand,
  runIgnoringRefusal,
} from "../io/tasks";
import { continueOfferAt, timerOrOfferTick } from "../model/continueOffer";
import { AppRoute, inTab, TABS } from "../app/routes";
import { Icon } from "../ui/Icon";
import { BarChart3, CalendarDays, Inbox, Pause, Play, Plus, Settings, Sun } from "../ui/icons";
import { CreateTaskDialog } from "./CreateTaskDialog";
import { EverhourStatus } from "./EverhourStatus";
import { TimelineButton } from "./TimelineButton";

const TAB_ICONS = { Today: Sun, Planning: CalendarDays, Review: BarChart3 } as const;

/** The clickable parts of the bar: the rest of it drags the desktop window. */
const NO_DRAG = "[-webkit-app-region:no-drag]";

const TopBarMessage = UiSchema.TaggedEnum({
  ClickedPause: { taskId: Schema.String },
  ClickedContinue: { taskId: Schema.String },
  ClickedBacklog: {},
  PressedTabShortcut: { tab: Schema.Literals(["Today", "Planning", "Review"]) },
  PressedBacklogShortcut: {},
  ClickedNewTask: {},
  RequestedCloseCreateTask: {},
  SubmittedCreateTask: {
    title: Schema.String,
    description: Schema.optional(Schema.String),
    estimateMinutes: Schema.optional(Schema.Number),
  },
  RequestedOpenTimeline: {},
});
export type TopBarMessage = typeof TopBarMessage.Type;

/**
 * `RequestedToggleBacklog`: the backlog button or ⌘B asks to open or close the drawer, which the root owns.
 * `RequestedOpenTimeline`: the Timeline popover's Details button asks to open the full timeline dialog.
 */
export const TopBarEvents = UiSchema.TaggedEnum({ RequestedToggleBacklog: {}, RequestedOpenTimeline: {} });

const TopBarDef = Html.component({
  name: "TopBar",
  props: Schema.Struct({
    route: AppRoute,
    today: Schema.String,
    backlogOpen: Schema.Boolean,
    /** Offer "New task": not while Linear is connected (`createsTasks`). */
    canCreate: Schema.Boolean,
  }),
  model: Schema.Struct({
    /** The "New task" dialog is open. */
    creating: Schema.Boolean,
  }),
  message: TopBarMessage,
  events: TopBarEvents,
  queries: {
    backlogCount: { query: GetBacklogCount, args: ({ props }) => ({ today: props.today }) },
    running: { query: GetRunningTimer, args: () => ({}) },
    keys: { query: GetLinearKeys, args: () => ({}) },
    lastWorked: { query: GetLastWorked, args: () => ({}) },
    /** The time the running timer and the continue offer are shown at. */
    now: {
      query: GetNow,
      args: ({ queries }) => timerOrOfferTick(queries.lastWorked, queries.running),
    },
  },
});

const NO_KEYS: ReadonlyMap<string, string> = new Map();

const localZone = DateTime.zoneMakeLocal();

const topBarView = TopBarDef.view((h, model) => {
  const { route, backlogOpen } = h.props;
  const nowMs = AsyncResult.getOrElse(h.queries.now, () => null);
  const running = AsyncResult.getOrElse(h.queries.running, () => null);
  const keys = AsyncResult.getOrElse(h.queries.keys, () => NO_KEYS);
  const backlogCount = AsyncResult.getOrElse(h.queries.backlogCount, () => 0);
  const offer = continueOfferAt(h.queries.lastWorked, h.queries.running, keys, nowMs);
  const onBacklogPage = route._tag === "Backlog";
  const drawerShown = backlogOpen && !onBacklogPage;

  return h.header
    .class(
      "flex h-11 shrink-0 items-center gap-2 border-b bg-sidebar pr-2 [-webkit-app-region:drag]",
      // Room for the window buttons of the desktop app.
      desktop !== undefined ? "pl-20" : "pl-2",
    )
    .children(
      h.nav.class("flex items-center gap-0.5 rounded-lg bg-sidebar-accent p-0.5", NO_DRAG).children(
        TABS.map((tab) =>
          h.a
            .key(tab.route._tag)
            .attrs({ href: AppRoute.print(tab.route), title: `⌘${tab.key}` })
            .class(
              "flex items-center gap-1.5 rounded-md px-3 py-1 text-[13px] font-medium",
              inTab(route, tab.route._tag)
                ? "bg-background text-foreground shadow-sm"
                : "text-sidebar-foreground/60 hover:text-sidebar-foreground",
            )
            .children(Icon(h, TAB_ICONS[tab.route._tag], "size-[14px]"), tab.label),
        ),
      ),
      h.div.class("ml-auto flex items-center gap-1", NO_DRAG).children(
        h.props.canCreate &&
          h.button
            .attrs({ type: "button", title: "New task (C)" })
            .class(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )
            .on("click", TopBarMessage.ClickedNewTask())
            .children(Icon(h, Plus, "size-[14px]"), "New task"),
        running !== null &&
          h.a
            .attrs({
              href: AppRoute.print(AppRoute.Task({ params: { id: running.taskId } })),
              "aria-label": `Running timer: ${running.title}`,
            })
            .class(
              "mr-1 flex max-w-72 items-center gap-2 rounded-full border bg-background px-3 py-1 text-[12px] hover:border-primary/50",
            )
            .children(
              h.span.class("size-1.5 shrink-0 animate-pulse rounded-full bg-primary"),
              h.span.class("truncate").children(keys.get(running.taskId) ?? running.title),
              h.span
                .class("shrink-0 tabular-nums text-muted-foreground")
                .children(formatMs(nowMs === null ? 0 : runningMs(running.runningSinceMs, nowMs, localZone))),
            ),
        running !== null &&
          h.button
            .attrs({ type: "button", "aria-label": "Pause timer", title: "Pause timer" })
            .class(
              "-ml-1 mr-1 rounded-full border bg-background p-1.5 text-sidebar-foreground/70 hover:border-primary/50 hover:text-foreground",
            )
            .on("click", TopBarMessage.ClickedPause({ taskId: running.taskId }))
            .children(Icon(h, Pause, "size-3")),
        offer !== null &&
          h.button
            .attrs({
              type: "button",
              "aria-label": `Continue ${offer.name}`,
              title: "Start the timer of the task you paused",
            })
            .class(
              "mr-1 flex max-w-72 items-center gap-2 rounded-full border border-dashed bg-background px-3 py-1 text-[12px] hover:border-primary/50",
            )
            .on("click", TopBarMessage.ClickedContinue({ taskId: offer.taskId }))
            .children(
              Icon(h, Play, "size-3 shrink-0 text-primary"),
              h.span.class("truncate").children(`Continue ${offer.name}`),
              h.span
                .class("shrink-0 tabular-nums text-muted-foreground")
                .children(`paused ${formatMinutes(Math.floor(Math.max(0, (nowMs ?? 0) - offer.pausedAtMs) / 1000))}`),
            ),
        EverhourStatus(h, { props: { today: h.props.today } }),
        TimelineButton(h, {
          props: { today: h.props.today },
          onEmit: { RequestedOpenDetails: () => TopBarMessage.RequestedOpenTimeline() },
        }),
        h.button
          .attrs({ type: "button", title: "⌘B", "aria-pressed": drawerShown ? "true" : "false" })
          .disabled(onBacklogPage)
          .class(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium disabled:opacity-40",
            drawerShown
              ? "bg-primary/15 text-foreground"
              : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          )
          .on("click", TopBarMessage.ClickedBacklog())
          .children(
            Icon(h, Inbox, "size-[14px]"),
            "Backlog",
            backlogCount > 0 &&
              h.span.class("text-[11px] font-normal tabular-nums text-sidebar-foreground/50").children(String(backlogCount)),
          ),
        h.a
          .attrs({ href: AppRoute.print(AppRoute.Settings()), "aria-label": "Settings" })
          .class(
            "rounded-md p-1.5",
            route._tag === "Settings"
              ? "bg-sidebar-accent text-foreground"
              : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          )
          .children(Icon(h, Settings, "size-[15px]")),
      ),
      model.creating &&
        CreateTaskDialog(h, {
          props: { today: h.props.today },
          onEmit: {
            Submitted: ({ title, description, estimateMinutes }) =>
              TopBarMessage.SubmittedCreateTask({ title, description, estimateMinutes }),
            RequestedClose: () => TopBarMessage.RequestedCloseCreateTask(),
          },
        }),
    );
});

/**
 * The app's navigation: three tabs, then "New task" (into the backlog; not
 * while Linear is connected), the running timer with a pause button (or, for
 * an hour after a pause, the task to continue), the backlog drawer toggle and
 * settings. ⌘1 to ⌘3 switch tabs and ⌘B toggles the drawer, also
 * while typing or with a dialog open. In the desktop app it is the window's title bar.
 */
export const TopBarNoDeps = TopBarDef.make({
  init: () => ({ creating: false }),
  update: {
    ClickedPause: ($, { taskId }) => $.run(runIgnoringRefusal({ _tag: "Pause", taskId })),
    ClickedContinue: ($, { taskId }) => $.run(runIgnoringRefusal({ _tag: "Start", taskId })),
    ClickedBacklog: ($) => $.emit(TopBarEvents.RequestedToggleBacklog()),
    PressedTabShortcut: ($, { tab }) =>
      $.run(Router.push(AppRoute, TABS.find((t) => t.route._tag === tab)!.route).pipe(Command.asNoop)),
    PressedBacklogShortcut: ($) => $.emit(TopBarEvents.RequestedToggleBacklog()),
    ClickedNewTask: ($) => $.evolve({ creating: true }),
    RequestedCloseCreateTask: ($) => $.evolve({ creating: false }),
    SubmittedCreateTask: ($, submitted) => $.evolve({ creating: false }).run(createSubmitted(submitted)),
    RequestedOpenTimeline: ($) => $.emit(TopBarEvents.RequestedOpenTimeline()),
  },
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      ...TABS.map((tab) => ({
        key: tab.key,
        meta: true,
        whileTyping: true,
        whileModal: true,
        message: TopBarMessage.PressedTabShortcut({ tab: tab.route._tag }),
      })),
      { key: "b", meta: true, whileTyping: true, whileModal: true, message: TopBarMessage.PressedBacklogShortcut() },
    ]),
  ],
  view: topBarView,
});

export const TopBar = TopBarNoDeps.pipe(
  Component.provide([
    GetBacklogCount.layer,
    GetRunningTimer.layer,
    GetLinearKeys.layer,
    GetLastWorked.layer,
    GetNow.layer,
    RunCommand.layer,
    CreateTask.layer,
  ]),
);
