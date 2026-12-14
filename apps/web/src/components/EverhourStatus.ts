import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Popover } from "effect/ui/kit/Popover";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type EverhourPill, needsYouCount, pillOf, runningSeconds } from "@/integrations/everhour/status";
import { formatMinutes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { elapsedSince } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { GetEverhourAttention, GetEverhourConnection, GetEverhourStatus } from "../io/everhour";
import { EverhourConnection } from "@/integrations/everhour/model";
import { Icon } from "../ui/Icon";
import { AlertTriangle, CircleAlert, CircleCheck, CloudOff, RefreshCw } from "../ui/icons";
import { PopoverContent } from "../ui/Popover";
import { EverhourPanel } from "./EverhourPanel";

/** The words on the pill; `quiet` is the part shown muted. */
const pillText = (pill: EverhourPill, todayS: number): { readonly text: string; readonly quiet?: string } => {
  switch (pill._tag) {
    case "Problem":
      return { text: pill.message };
    case "Offline":
      return { text: pill.toSendS > 0 ? `Offline, ${formatMinutes(pill.toSendS)} to send` : "Offline" };
    case "NeedsYou":
      return { text: `${pill.count} to check` };
    case "Sending":
      return { text: pill.toSendS > 0 ? `Sending ${formatMinutes(pill.toSendS)}` : "Sending" };
    case "InSync":
      return { text: formatMinutes(todayS), quiet: "today" };
  }
};

const PILL_ICON = {
  Problem: AlertTriangle,
  Offline: CloudOff,
  NeedsYou: CircleAlert,
  Sending: RefreshCw,
  InSync: CircleCheck,
} as const;

// `data-popup-open` is the kit's open state.
const PILL_STYLE = {
  Problem: "bg-destructive/10 font-medium text-destructive",
  Offline: "text-sidebar-foreground/60 hover:bg-sidebar-accent data-[popup-open]:bg-sidebar-accent",
  NeedsYou: "bg-amber-100 font-medium text-amber-900",
  Sending: "text-sidebar-foreground/60 hover:bg-sidebar-accent data-[popup-open]:bg-sidebar-accent",
  InSync: "text-sidebar-foreground hover:bg-sidebar-accent data-[popup-open]:bg-sidebar-accent",
} as const;

const EverhourStatusMessage = UiSchema.TaggedEnum({
  RequestedOpenPanel: {},
  RequestedClosePanel: {},
});
export type EverhourStatusMessage = typeof EverhourStatusMessage.Type;

const NO_ATTENTION = { differences: [], refused: [], unmatched: [], elsewhere: [] };

const EverhourPillDef = Html.component({
  name: "EverhourPill",
  props: Schema.Struct({ today: Schema.String, connection: EverhourConnection }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: EverhourStatusMessage,
  queries: {
    status: { query: GetEverhourStatus, args: () => ({}) },
    attention: { query: GetEverhourAttention, args: () => ({}) },
    /**
     * While Everhour's timer runs: the pill shows its minutes, the open panel
     * its time to the second in its first minute.
     */
    now: {
      query: GetNow,
      args: ({ model, queries }) => {
        const timer = AsyncResult.getOrElse(queries.status, () => null)?.timer ?? null;
        if (timer?._tag !== "Running") return undefined;
        return model.open ? elapsedSince(timer.sinceMs) : { since: timer.sinceMs, from: timer.sinceMs + 60_000 };
      },
    },
  },
  restore: (model) => ({ ...model, open: false }),
});

const everhourPillView = EverhourPillDef.view((h, { open }) => {
  const status = AsyncResult.getOrElse(h.queries.status, () => null);
  const now = AsyncResult.getOrElse(h.queries.now, () => null);
  if (status === null || (status.timer._tag === "Running" && now === null)) return h.text("");
  // Without a running timer the time is not shown.
  const nowMs = now ?? 0;
  const attention = AsyncResult.getOrElse(h.queries.attention, () => NO_ATTENTION);
  const { today, connection } = h.props;

  const pill = pillOf({
    lastError: connection.lastError,
    reachable: status.reachable,
    needsYou: needsYouCount(attention, status.timer),
    toSendS: status.toSendS,
    timer: status.timer,
  });
  const liveS = runningSeconds(status.timer, today, nowMs);
  const todayS = (status.week.find((day) => day.day === today)?.seconds ?? 0) + liveS;
  const { text, quiet } = pillText(pill, todayS);
  const label = quiet === undefined ? text : `${text} ${quiet}`;

  return Popover(h, {
    props: { open, align: "end", sideOffset: 8, collisionPadding: 8 },
    onEmit: {
      RequestedOpen: () => EverhourStatusMessage.RequestedOpenPanel(),
      RequestedClose: () => EverhourStatusMessage.RequestedClosePanel(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("contents").children(
        popover
          .trigger({
            element: h.button
              .attrs({ type: "button", "aria-label": `Everhour: ${label}`, title: `Everhour: ${label}` })
              .class(cn("mr-1 flex max-w-64 items-center gap-1.5 rounded-md px-2 py-1 text-[12px]", PILL_STYLE[pill._tag])),
          })
          .children(
            Icon(h, PILL_ICON[pill._tag], cn("size-[14px] shrink-0", pill._tag === "InSync" && "text-green-600")),
            h.span.class("truncate tabular-nums").children(text),
            quiet !== undefined && h.span.class("text-sidebar-foreground/50").children(quiet),
          ),
        PopoverContent(h, popover, {
          className: "max-h-(--available-height) w-[380px] overflow-y-auto p-0 text-[12px]",
          children: [
            EverhourPanel(h, {
              props: {
                connection,
                status,
                attention,
                problem: pill._tag === "Problem",
                today,
                nowMs,
                liveS,
              },
              onEmit: { Navigated: () => EverhourStatusMessage.RequestedClosePanel() },
            }),
          ],
        }),
      ),
  });
});

/** The pill and its panel. */
const EverhourPillNoDeps = EverhourPillDef.make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenPanel: ($) => $.evolve({ open: true }),
    RequestedClosePanel: ($) => $.evolve({ open: false }),
  },
  view: everhourPillView,
});

const EverhourPill = EverhourPillNoDeps.pipe(
  Component.provide([GetEverhourStatus.layer, GetEverhourAttention.layer, GetNow.layer]),
);

/**
 * The Everhour status in the top bar, while Everhour is connected: one pill
 * that says whether the tracked time is in Everhour, and opens the details.
 */
const EverhourStatusNoDeps = Html.component({
  name: "EverhourStatus",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { connection: { query: GetEverhourConnection, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const connection = Option.getOrNull(AsyncResult.getOrElse(h.queries.connection, Option.none));
    return connection === null ? h.text("") : EverhourPill(h, { props: { today: h.props.today, connection } });
  },
});

export const EverhourStatus = EverhourStatusNoDeps.pipe(Component.provide(GetEverhourConnection.layer));
