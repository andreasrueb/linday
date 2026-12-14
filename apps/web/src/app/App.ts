import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Head from "effect/ui/Head";
import * as Router from "effect/ui/Router";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AppLayer } from "@/data/AppLayer";
import { BacklogView, DEFAULT_VIEW } from "@/lib/backlogView";
import { firstLineOf } from "@/lib/cause";
import { desktop } from "@/lib/desktop";
import { OpenFailureKind, openFailureOf } from "@/lib/openFailure";
import { millisUntilNextDay, today } from "@/lib/time";
import { BacklogDrawer } from "../components/BacklogDrawer";
import { CommandPalette } from "../components/CommandPalette";
import { DesktopSync } from "../components/DesktopSync";
import { OpenFailure } from "../components/OpenFailure";
import { RunningTimerBanner } from "../components/RunningTimerBanner";
import { TimelineDialog } from "../components/TimelineDialog";
import { TopBar } from "../components/TopBar";
import { UpdateNotice } from "../components/UpdateNotice";
import { GetLinearConnection, SyncLinear } from "../io/linear";
import { createsTasks } from "../model/taskCreation";
import { StartDay } from "../io/tasks";
import { BacklogPage } from "../pages/BacklogPage";
import { PlanningPage } from "../pages/PlanningPage";
import { ReviewMode, ReviewPage } from "../pages/ReviewPage";
import { SettingsPage } from "../pages/SettingsPage";
import { TaskPage } from "../pages/TaskPage";
import { TodayPage } from "../pages/TodayPage";
import { Button } from "../ui/Button";
import { ReloadPage } from "./reload";
import { AppRoute } from "./routes";
import { dailyBackup } from "./backup";
import { everhourBackground, everhourWake, linearAutoSync } from "./sync";
import { systemZoneChanged, watchSystemZone } from "./zone";

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  SucceededStartDay: { today: Schema.String },
  CompletedReadToday: { today: Schema.String },
  ChangedSystemZone: {},
  PassedMidnight: {},
  FocusedWindow: {},
  RequestedToggleBacklog: {},
  RequestedOpenTimeline: {},
  RequestedCloseTimeline: {},
  RequestedBacklogView: { view: BacklogView },
  RequestedReviewMode: { mode: ReviewMode },
  FailedOpenData: { reason: Schema.String, kind: OpenFailureKind },
  FailedStartDay: { reason: Schema.String },
  ClickedRetryStartDay: {},
});
export type AppMessage = typeof AppMessage.Type;

/**
 * Reads today's local date, to see whether the day changed while the window
 * was away (asleep, in the background), or whether the system's time zone
 * changed, after which the app reloads (`app/zone.ts`).
 */
export const readToday = Effect.gen(function* () {
  if (yield* systemZoneChanged) return AppMessage.ChangedSystemZone();
  return AppMessage.CompletedReadToday({ today: yield* today });
});

export class ReadToday extends Command.Service<ReadToday>()("app/ReadToday", { success: AppMessage }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zone = yield* DateTime.CurrentTimeZone;
      return () => readToday.pipe(Effect.provideService(DateTime.CurrentTimeZone, zone));
    }),
  );
}

/** Waits until just after the next local midnight. */
const nextDay = Effect.gen(function* () {
  const now = yield* DateTime.nowInCurrentZone;
  yield* Effect.sleep(Duration.millis(millisUntilNextDay(now) + 1000));
});

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    /** Today's local date, once the day has been started. */
    today: Schema.NullOr(Schema.String),
    /** Whether the backlog drawer is open; kept while the app runs. */
    backlogOpen: Schema.Boolean,
    /** Whether the full Timeline detail dialog is open. */
    timelineOpen: Schema.Boolean,
    /** How the backlog list and drawer sort and filter; kept while the app runs. */
    backlogView: BacklogView,
    /** What Review shows, Balance or Days; kept while the app runs. */
    reviewMode: ReviewMode,
    /** Why the data could not be opened: the kind of failure and the first line of the cause. */
    failure: Schema.NullOr(Schema.Struct({ kind: OpenFailureKind, reason: Schema.String })),
    /** Why a later day change (at midnight, or a new date seen on focus) failed; the app stays. */
    dayFailure: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
  queries: {
    /**
     * The Linear connection, read once here: with Linear connected the app
     * offers no way to create a task (`createsTasks`), and the root passes
     * that down. Read once the day is started; the app shows once it is read.
     */
    linear: { query: GetLinearConnection, args: ({ model }) => (model.today === null ? undefined : {}) },
  },
});

const page = (
  h: Html.H<AppMessage>,
  route: AppRoute,
  today: string,
  view: BacklogView,
  reviewMode: ReviewMode,
  canCreate: boolean,
) => {
  // Keyed by the day too: past midnight every page starts over on the new day.
  const key = `${today}${AppRoute.printPath(route)}`;
  return AppRoute.match(route, {
    Index: () => h.text(""),
    Today: () => TodayPage(h, { key, props: { initialDay: today, today, canCreate } }),
    TodayOn: ({ params }) => TodayPage(h, { key, props: { initialDay: params.date, today, canCreate } }),
    Planning: () => PlanningPage(h, { key, props: { today } }),
    Backlog: () =>
      BacklogPage(h, {
        key,
        props: { today, view, canCreate },
        onEmit: { RequestedView: ({ view }) => AppMessage.RequestedBacklogView({ view }) },
      }),
    Review: () =>
      ReviewPage(h, {
        key,
        props: { today, mode: reviewMode },
        onEmit: { RequestedMode: ({ mode }) => AppMessage.RequestedReviewMode({ mode }) },
      }),
    Balance: () => h.text(""),
    Task: ({ params }) => TaskPage(h, { key, props: { id: params.id, today } }),
    Settings: () => SettingsPage(h, { key, props: { today } }),
    NotFound: () =>
      h.section
        .class("p-4 text-[13px]")
        .children(
          h.h2.class("font-semibold").children("Page not found"),
          h.a.attr("href", AppRoute.print(AppRoute.Today())).class("underline").children("Go to today"),
        ),
  });
};

const appView = AppDef.view((h, { route, today, backlogOpen, timelineOpen, backlogView, reviewMode, failure, dayFailure }) => {
  if (failure !== null) return OpenFailure(h, { props: { ...failure, inDesktop: desktop !== undefined } });
  // Until the Linear connection is read, nothing shows: neither a create button nor the Linear wording may flash.
  if (today === null || AsyncResult.isInitial(h.queries.linear)) return h.div.class("h-screen");
  const canCreate = createsTasks(h.queries.linear);
  return h.div.class("flex h-screen flex-col").children(
    desktop !== undefined && DesktopSync(h, {}),
    TopBar(h, {
      key: today,
      props: { route, today, backlogOpen, canCreate },
      onEmit: {
        RequestedToggleBacklog: () => AppMessage.RequestedToggleBacklog(),
        RequestedOpenTimeline: () => AppMessage.RequestedOpenTimeline(),
      },
    }),
    dayFailure !== null &&
      h.div
        .attr("role", "alert")
        .class("flex items-center gap-3 border-b bg-destructive/10 px-4 py-1.5 text-[12px] text-destructive")
        .children(
          h.span(`The new day could not be started. (${dayFailure})`),
          Button(h, { variant: "outline", size: "sm", className: "ml-auto h-7 text-[12px]" })
            .on("click", AppMessage.ClickedRetryStartDay())
            .children("Retry"),
        ),
    desktop !== undefined && UpdateNotice(h, {}),
    RunningTimerBanner(h, {}),
    CommandPalette(h, {
      key: today,
      props: { today, route, canCreate },
      onEmit: { RequestedToggleBacklog: () => AppMessage.RequestedToggleBacklog() },
    }),
    timelineOpen &&
      TimelineDialog(h, {
        key: today,
        props: { initialDay: today, today },
        onEmit: { RequestedClose: () => AppMessage.RequestedCloseTimeline() },
      }),
    h.div.class("flex min-h-0 flex-1").children(
      h.main.class("min-h-0 min-w-0 flex-1 overflow-hidden").children(page(h, route, today, backlogView, reviewMode, canCreate)),
      // The backlog list shows the same tasks, so the drawer stays closed beside it.
      backlogOpen &&
        route._tag !== "Backlog" &&
        BacklogDrawer(h, {
          key: today,
          props: { today, view: backlogView, canCreate },
          onEmit: { RequestedView: ({ view }) => AppMessage.RequestedBacklogView({ view }) },
        }),
    ),
  );
});

/**
 * Starts the day; the app shows it once that is done. A failure at launch
 * shows the error screen; a later one keeps the app with a notice.
 */
const startDay = StartDay.make().pipe(
  Command.match({
    onSuccess: (today) => AppMessage.SucceededStartDay({ today }),
    onFailure: ({ reason }) => AppMessage.FailedStartDay({ reason }),
  }),
);

/** `/` shows today's board. */
const toToday = Router.replace(AppRoute, AppRoute.Today()).pipe(Command.asNoop);

/** The balance's own address shows Review, with the balance chosen. */
const toReview = Router.replace(AppRoute, AppRoute.Review()).pipe(Command.asNoop);

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const started = $.set({
      route: $.props.route,
      today: null,
      backlogOpen: false,
      timelineOpen: false,
      backlogView: DEFAULT_VIEW,
      reviewMode: $.props.route._tag === "Balance" ? "balance" : "days",
      failure: null,
      dayFailure: null,
    }).run(startDay);
    return $.props.route._tag === "Index"
      ? started.run(toToday)
      : $.props.route._tag === "Balance"
        ? started.run(toReview)
        : started;
  },
  update: {
    ChangedRoute: ($, { route }) =>
      route._tag === "Index"
        ? $.evolve({ route }).run(toToday)
        : route._tag === "Balance"
          ? $.evolve({ route, reviewMode: "balance" }).run(toReview)
          : $.evolve({ route }),
    SucceededStartDay: ($, { today }) => $.evolve({ today, dayFailure: null }),
    // Timers fire late in a background window and during sleep: a new date seen on focus starts the day.
    CompletedReadToday: ($, { today }) => (today === $.model.today ? $.model : $.run(startDay)),
    PassedMidnight: ($) => $.run(startDay),
    // Every date and time is read again in the new zone; the data, a running timer included, is in the database.
    ChangedSystemZone: ($) => $.run(ReloadPage.make()),
    FocusedWindow: ($) => $.run(ReadToday.make(), SyncLinear.make()),
    RequestedToggleBacklog: ($) => $.evolve({ backlogOpen: (open) => !open }),
    RequestedOpenTimeline: ($) => $.evolve({ timelineOpen: true }),
    RequestedCloseTimeline: ($) => $.evolve({ timelineOpen: false }),
    RequestedBacklogView: ($, { view }) => $.evolve({ backlogView: view }),
    RequestedReviewMode: ($, { mode }) => $.evolve({ reviewMode: mode }),
    FailedOpenData: ($, { reason, kind }) => $.evolve({ failure: { reason, kind } }),
    FailedStartDay: ($, { reason }) =>
      $.model.today === null ? $.evolve({ failure: { reason, kind: "unknown" } }) : $.evolve({ dayFailure: reason }),
    ClickedRetryStartDay: ($) => $.run(startDay),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    ...(model.today === null
      ? []
      : [
          // A new day: the day change runs again, and every page shows the new date.
          Subscription.make("midnight", model.today, () => Stream.fromEffect(Effect.as(nextDay, AppMessage.PassedMidnight()))),
          HtmlSubscription.onWindow("focus", AppMessage.FocusedWindow()),
          watchSystemZone(AppMessage.ChangedSystemZone()),
          linearAutoSync,
          ...(desktop === undefined ? [] : [everhourBackground, everhourWake, dailyBackup(model.today)]),
        ]),
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Linday`)],
  view: appView,
});

/**
 * The root. It owns the data services' lifetime (the database worker opens
 * once, here), so every page and component below resolves its queries and
 * commands from this instance. A database that cannot be opened shows an
 * error screen saying why (`OpenFailure`), with the first line of the cause.
 */
export const App = Component.provide(
  AppNoDeps,
  Layer.mergeAll(StartDay.layer, ReadToday.layer, SyncLinear.layer, GetLinearConnection.layer).pipe(Layer.provideMerge(AppLayer)),
  {
    onFailure: (failure: AsyncResult.Failure<never, unknown>) =>
      AppMessage.FailedOpenData({ reason: firstLineOf(failure.cause), kind: openFailureOf(failure.cause) }),
  },
);
