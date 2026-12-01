import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as Subscription from "@effect/ui/Subscription";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type LastWorked, RunningTimer } from "@/data/Reads";
import { type DesktopBridge, desktop } from "@/lib/desktop";
import { CONTINUE_OFFER_MS } from "@/lib/continue";
import { GetNow } from "../app/clock";
import { GetLinearKeys } from "../io/linear";
import { GetLastWorked, GetRunningTimer, RunCommand, runIgnoringRefusal } from "../io/tasks";
import { continueOfferAt } from "../model/continueOffer";

/** What the desktop app's preload adds to the window (`window.lindayDesktop`). */
class MenuBar extends Context.Service<MenuBar, DesktopBridge>()("desktop/MenuBar") {
  /** The window's bridge; only built where it exists (`desktop !== undefined`). */
  static readonly layer = Layer.effect(
    MenuBar,
    Effect.suspend(() => (desktop === undefined ? Effect.die("no desktop bridge") : Effect.succeed(desktop))),
  );
}

const MenuBarTimer = Schema.Struct({ ...RunningTimer.fields, ticketKey: Schema.NullOr(Schema.String) });
const MenuBarContinue = Schema.Struct({ taskId: Schema.String, name: Schema.String });

/** Shows the running timer in the menu bar, or clears it with `null`. */
export class ShowTimerInMenuBar extends Command.Service<ShowTimerInMenuBar>()("desktop/ShowTimerInMenuBar", {
  args: { timer: Schema.NullOr(MenuBarTimer) },
}) {
  static readonly layer = this.toLayer(
    MenuBar.useSync(
      (bridge) =>
        ({ timer }: { readonly timer: typeof MenuBarTimer.Type | null }) =>
          Effect.sync(() => bridge.setRunningTimer(timer)),
    ),
  );
}

/** Offers a task to continue in the menu bar, or clears the offer with `null`. */
export class ShowContinueOfferInMenuBar extends Command.Service<ShowContinueOfferInMenuBar>()(
  "desktop/ShowContinueOfferInMenuBar",
  { args: { offer: Schema.NullOr(MenuBarContinue) } },
) {
  static readonly layer = this.toLayer(
    MenuBar.useSync(
      (bridge) =>
        ({ offer }: { readonly offer: typeof MenuBarContinue.Type | null }) =>
          Effect.sync(() => bridge.setContinueOffer(offer)),
    ),
  );
}

export const DesktopSyncMessage = UiSchema.TaggedEnum({
  ChangedNow: {},
  ChangedRunningTimer: {},
  ChangedLinearKeys: {},
  ChangedLastWorked: {},
  RequestedPauseFromMenuBar: { taskId: Schema.String },
  RequestedContinueFromMenuBar: { taskId: Schema.String },
});
export type DesktopSyncMessage = typeof DesktopSyncMessage.Type;

type Result<A> = AsyncResult.AsyncResult<A, never>;

const DesktopSyncDef = Html.component({
  name: "DesktopSync",
  model: Schema.Struct({
    /** The offer the menu bar shows, so it is sent again only when it changes. */
    shownOffer: Schema.NullOr(MenuBarContinue),
  }),
  message: DesktopSyncMessage,
  queries: {
    running: { query: GetRunningTimer, args: () => ({}), onChange: () => DesktopSyncMessage.ChangedRunningTimer() },
    keys: { query: GetLinearKeys, args: () => ({}), onChange: () => DesktopSyncMessage.ChangedLinearKeys() },
    lastWorked: { query: GetLastWorked, args: () => ({}), onChange: () => DesktopSyncMessage.ChangedLastWorked() },
    /** The time the continue offer is judged at: once, and again when the offer ends. */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const running = AsyncResult.getOrElse(queries.running, () => undefined);
        const lastWorked = AsyncResult.getOrElse(queries.lastWorked, () => null);
        if (running !== null || lastWorked === null) return undefined;
        const endsAtMs = lastWorked.endedAtMs + CONTINUE_OFFER_MS;
        return { since: endsAtMs, from: endsAtMs, until: endsAtMs };
      },
      onChange: () => DesktopSyncMessage.ChangedNow(),
    },
  },
  restore: false,
});

interface MenuBarData {
  readonly running: Result<RunningTimer | null>;
  readonly keys: Result<ReadonlyMap<string, string>>;
  readonly lastWorked: Result<LastWorked | null>;
}

/**
 * The running timer as the menu bar shows it, with its Linear key, or
 * `undefined` until both are loaded: while a query refreshes, the menu bar
 * keeps the last timer instead of flickering off or to the title.
 */
const menuBarTimer = (data: MenuBarData): typeof MenuBarTimer.Type | null | undefined => {
  const running = AsyncResult.getOrElse(data.running, () => undefined);
  const keys = AsyncResult.getOrElse(data.keys, () => undefined);
  if (running === undefined || keys === undefined) return undefined;
  return running === null ? null : { ...running, ticketKey: keys.get(running.taskId) ?? null };
};

const NO_KEYS: ReadonlyMap<string, string> = new Map();

const offerOf = (data: MenuBarData, nowMs: number | null): typeof MenuBarContinue.Type | null => {
  const offer = continueOfferAt(
    data.lastWorked,
    data.running,
    AsyncResult.getOrElse(data.keys, () => NO_KEYS),
    nowMs,
  );
  return offer === null ? null : { taskId: offer.taskId, name: offer.name };
};

const sameOffer = (a: typeof MenuBarContinue.Type | null, b: typeof MenuBarContinue.Type | null) =>
  a === b || (a !== null && b !== null && a.taskId === b.taskId && a.name === b.name);

/** A Stream of the task ids the menu bar asks for through `listen`, for as long as it runs. */
const requests = (listen: (bridge: DesktopBridge) => (listener: (taskId: string) => void) => () => void) =>
  Stream.callback<string, never, MenuBar>((queue) =>
    Effect.gen(function* () {
      const bridge = yield* MenuBar;
      const unsubscribe = listen(bridge)((taskId) => Queue.offerUnsafe(queue, taskId));
      yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
    }),
  );

/**
 * Keeps the desktop app's menu bar in step with the running timer (with its
 * Linear key) and the task to continue after a pause, and pauses a timer or
 * starts that task again when the menu bar asks to. Draws nothing. Mounted
 * by the root only where the desktop bridge exists.
 */
export const DesktopSyncNoDeps = DesktopSyncDef.make({
  init: () => ({ shownOffer: null }),
  update: ($, message) => {
    /** Tells the menu bar the offer as of now, if it changed (or `always`), once the timer is known. */
    const offerNow = (always: boolean) => {
      if (AsyncResult.getOrElse($.queries.running, () => undefined) === undefined) return $.set($.model);
      const offer = offerOf(
        $.queries,
        AsyncResult.getOrElse($.queries.now, () => null),
      );
      return !always && sameOffer(offer, $.model.shownOffer)
        ? $.set($.model)
        : $.evolve({ shownOffer: offer }).run(ShowContinueOfferInMenuBar.make({ offer }));
    };
    const timer = menuBarTimer($.queries);
    switch (message._tag) {
      case "ChangedNow":
      case "ChangedLastWorked":
        return offerNow(false);
      case "ChangedRunningTimer":
        return timer === undefined ? offerNow(true) : offerNow(true).run(ShowTimerInMenuBar.make({ timer }));
      case "ChangedLinearKeys":
        return timer === undefined ? offerNow(false) : offerNow(false).run(ShowTimerInMenuBar.make({ timer }));
      case "RequestedPauseFromMenuBar":
        return $.run(runIgnoringRefusal({ _tag: "Pause", taskId: message.taskId }));
      case "RequestedContinueFromMenuBar":
        return $.run(runIgnoringRefusal({ _tag: "Start", taskId: message.taskId }));
    }
  },
  subscriptions: () => [
    Subscription.make(
      "pauseRequests",
      requests((bridge) => (listener) => bridge.onPauseRequested(listener)).pipe(
        Stream.map((taskId) => DesktopSyncMessage.RequestedPauseFromMenuBar({ taskId })),
      ),
    ),
    Subscription.make(
      "continueRequests",
      requests((bridge) => (listener) => bridge.onContinueRequested(listener)).pipe(
        Stream.map((taskId) => DesktopSyncMessage.RequestedContinueFromMenuBar({ taskId })),
      ),
    ),
  ],
  view: (h) => h.text(""),
});

export const DesktopSync = DesktopSyncNoDeps.pipe(
  Component.provide([
    GetRunningTimer.layer,
    GetLinearKeys.layer,
    GetLastWorked.layer,
    GetNow.layer,
    RunCommand.layer,
    ShowTimerInMenuBar.layer.pipe(Layer.provide(MenuBar.layer)),
    ShowContinueOfferInMenuBar.layer.pipe(Layer.provide(MenuBar.layer)),
    MenuBar.layer,
  ]),
);
