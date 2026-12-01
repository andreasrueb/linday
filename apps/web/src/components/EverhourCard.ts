import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { desktop } from "@/lib/desktop";
import { DisconnectEverhour, GetEverhourConnection, SyncEverhour } from "../io/everhour";
import { EverhourConnection } from "@/integrations/everhour/EverhourSync";
import { ApiKeyForm } from "./ApiKeyForm";
import { ConnectionHeader, DisconnectButton } from "./ConnectionHeader";

// ---------------------------------------------------------------------------
// Connected: sync and disconnect.
// ---------------------------------------------------------------------------

export const EverhourConnectedMessage = UiSchema.TaggedEnum({ ClickedSync: {}, ClickedDisconnect: {} });
export type EverhourConnectedMessage = typeof EverhourConnectedMessage.Type;

const EverhourConnectedNoDeps = Html.component({
  name: "EverhourConnected",
  props: Schema.Struct({ connection: EverhourConnection }),
  model: Schema.Struct({}),
  message: EverhourConnectedMessage,
}).make({
  init: () => ({}),
  update: {
    ClickedSync: ($) => $.run(SyncEverhour.make()),
    ClickedDisconnect: ($) => $.run(DisconnectEverhour.make()),
  },
  view: (h) => {
    const { connection } = h.props;
    return h.div.class("mt-3 flex flex-col gap-4").children(
      ...ConnectionHeader(h, {
        connectedAs: `Connected to ${connection.teamName} as ${connection.userName}.`,
        syncing: h.isRunning(SyncEverhour),
        lastSyncAtMs: connection.lastSyncAtMs,
        lastError: connection.lastError,
        onSync: EverhourConnectedMessage.ClickedSync(),
      }),
      h.p
        .class("text-[12px] text-muted-foreground")
        .children("The Everhour status in the top bar shows the timer, the week's totals and anything that needs you."),
      DisconnectButton(h, EverhourConnectedMessage.ClickedDisconnect()),
    );
  },
});

const EverhourConnected = EverhourConnectedNoDeps.pipe(Component.provide([SyncEverhour.layer, DisconnectEverhour.layer]));

// ---------------------------------------------------------------------------
// The card.
// ---------------------------------------------------------------------------

const EverhourCardDef = Html.component({
  name: "EverhourCard",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { connection: { query: GetEverhourConnection, args: () => ({}) } },
});

/**
 * Connects Everhour, for those whose team books its time there; desktop app only.
 */
const EverhourCardNoDeps = EverhourCardDef.make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const connection = Option.getOrNull(AsyncResult.getOrElse(h.queries.connection, Option.none));
    return h.section
      .attr("aria-label", "Everhour")
      .class("rounded-lg border bg-card p-5")
      .children(
        h.h3.class("text-[13px] font-semibold text-foreground").children("Everhour"),
        h.p
          .class("mt-1 text-[12px] text-muted-foreground")
          .children(
            "Everhour holds your time. Starting a task here starts Everhour's timer on the same task, and a timer you start in Everhour runs here too. What the timer misses (time tracked offline, entries you add or change) follows in whole minutes, and time added in Everhour shows here. Time tracked before you connect counts as already in Everhour.",
          ),
        desktop === undefined
          ? h.p.class("mt-3 text-[12px] text-muted-foreground").children("Available in the desktop app.")
          : connection === null
            ? ApiKeyForm(h, {
                key: "connect",
                props: {
                  service: "everhour",
                  label: "Everhour API key",
                  submitLabel: "Connect Everhour",
                  hint: "Find it in Everhour under Settings, My profile. Everhour has no read-only key: it can change anything you can change, so Linday keeps it in the macOS Keychain and only books your own time on the tasks it matched.",
                },
              })
            : EverhourConnected(h, { key: "connected", props: { connection } }),
      );
  },
});

export const EverhourCard = EverhourCardNoDeps.pipe(Component.provide(GetEverhourConnection.layer));
