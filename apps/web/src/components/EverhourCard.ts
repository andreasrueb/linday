import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { AlertDialog } from "effect/ui/kit/AlertDialog";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { desktop } from "@/lib/desktop";
import { DisconnectEverhour, DisconnectEverhourAnyway, GetEverhourConnection, SyncEverhour } from "../io/everhour";
import { EverhourConnection } from "@/integrations/everhour/model";
import * as Command from "effect/ui/Command";
import { Button } from "../ui/Button";
import { DialogContent, DialogTitle } from "../ui/Dialog";
import { ApiKeyForm } from "./ApiKeyForm";
import { ConnectionHeader, DisconnectButton } from "./ConnectionHeader";
import { EverhourHistory } from "./EverhourHistory";

// ---------------------------------------------------------------------------
// Connected: sync and disconnect.
// ---------------------------------------------------------------------------

export const EverhourConnectedMessage = UiSchema.TaggedEnum({
  ClickedSync: {},
  ClickedDisconnect: {},
  RequestedCloseConfirm: {},
  ClickedConfirmDisconnect: {},
  ClickedDisconnectAnyway: {},
  FailedDisconnect: { message: Schema.String },
});
export type EverhourConnectedMessage = typeof EverhourConnectedMessage.Type;

/** What disconnecting changes, as the confirmation says it (`lib/balance.ts`, `timeOffSync.ts`). */
export const DISCONNECT_CONSEQUENCES =
  "Your balance then counts the time tracked in Linday on every day, not Everhour's day totals. Time off from Everhour stays on past days and is removed from today on.";

export const EverhourConnectedNoDeps = Html.component({
  name: "EverhourConnected",
  props: Schema.Struct({ connection: EverhourConnection }),
  model: Schema.Struct({
    /** Whether "Disconnect" asks to confirm what changes. */
    confirming: Schema.Boolean,
    /** Why the last "Disconnect" changed nothing: Everhour's timer could not be stopped. */
    notDisconnected: Schema.NullOr(Schema.String),
  }),
  message: EverhourConnectedMessage,
}).make({
  init: () => ({ confirming: false, notDisconnected: null }),
  update: {
    ClickedSync: ($) => $.run(SyncEverhour.make()),
    ClickedDisconnect: ($) => $.evolve({ confirming: true }),
    RequestedCloseConfirm: ($) => $.evolve({ confirming: false }),
    // Run from here, which stays mounted while the dialog closes, so the disconnect starts.
    ClickedConfirmDisconnect: ($) =>
      $.evolve({ confirming: false, notDisconnected: null }).run(
        DisconnectEverhour.make().pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: (error) => EverhourConnectedMessage.FailedDisconnect({ message: error.message }),
          }),
        ),
      ),
    ClickedDisconnectAnyway: ($) => $.evolve({ notDisconnected: null }).run(DisconnectEverhourAnyway.make()),
    FailedDisconnect: ($, { message }) => $.evolve({ notDisconnected: message }),
  },
  view: (h, { confirming, notDisconnected }) => {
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
      connection.timeOffUnavailable === true &&
        h.p
          .class("text-[12px] text-muted-foreground")
          .children(
            "Everhour does not let your account read time off, so Linday shows none from there. Tracking, booking and day totals work as usual.",
          ),
      notDisconnected !== null &&
        h.div
          .attr("role", "alert")
          .class("flex flex-col gap-2 text-[12px]")
          .children(
            h.p.class("text-destructive").children(notDisconnected),
            h.div.children(
              Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
                .on("click", EverhourConnectedMessage.ClickedDisconnectAnyway())
                .children("Disconnect anyway"),
            ),
          ),
      EverhourHistory(h, {}),
      DisconnectButton(h, EverhourConnectedMessage.ClickedDisconnect()),
      confirming &&
        AlertDialog(h, {
          props: { open: true },
          onEmit: {
            RequestedOpen: () => undefined,
            RequestedClose: () => EverhourConnectedMessage.RequestedCloseConfirm(),
            Settled: () => undefined,
          },
          view: (dialog) =>
            DialogContent(h, dialog, {
              className: "max-w-md gap-3",
              close: false,
              children: [
                DialogTitle(h, dialog, "text-[15px]").children("Disconnect Everhour?"),
                dialog.description(h.p.class("text-[13px] text-muted-foreground")).children(DISCONNECT_CONSEQUENCES),
                h.div
                  .class("mt-2 flex justify-end gap-2")
                  .children(
                    dialog.initialFocus(dialog.close(Button(h, { variant: "ghost", size: "sm" }))).children("Stay connected"),
                    Button(h, { variant: "destructive", size: "sm" })
                      .on("click", EverhourConnectedMessage.ClickedConfirmDisconnect())
                      .children("Disconnect"),
                  ),
              ],
            }) ?? h.text(""), // Nothing while it closes: an alert dialog's view takes no `undefined`.
        }),
    );
  },
});

const EverhourConnected = EverhourConnectedNoDeps.pipe(
  Component.provide([SyncEverhour.layer, DisconnectEverhour.layer, DisconnectEverhourAnyway.layer]),
);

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
            "Everhour holds your time. Starting a task here starts Everhour's timer on the same task, and a timer you start in Everhour runs here too. What the timer misses (time tracked offline, entries you add or change) follows in whole minutes, and time added in Everhour shows here. Time tracked before you first connect counts as already in Everhour; time tracked while you are disconnected is sent when you connect the same account again.",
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
