import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as Subscription from "@effect/ui/Subscription";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { GetRunningTimer } from "../io/tasks";
import { AppUpdates, readyUpdates, RestartToUpdate } from "../io/updates";
import { Button } from "../ui/Button";

export const UpdateNoticeMessage = UiSchema.TaggedEnum({
  DownloadedUpdate: { version: Schema.String },
  ClickedRestart: {},
  FailedRestart: { message: Schema.String },
});
export type UpdateNoticeMessage = typeof UpdateNoticeMessage.Type;

const UpdateNoticeDef = Html.component({
  name: "UpdateNotice",
  model: Schema.Struct({
    /** The downloaded update, or `null` while there is none. */
    version: Schema.NullOr(Schema.String),
    /** Set once "Restart now" was clicked, until the app quits or the restart fails. */
    restarting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: UpdateNoticeMessage,
  queries: { running: { query: GetRunningTimer, args: () => ({}) } },
  restore: false,
});

/**
 * Says that a downloaded update is ready, with "Restart now". The restart
 * goes through the app's normal quit; a running timer is saved with its start
 * and keeps running after it, which the notice says while one runs. Without a
 * click the update is installed the next time the app quits. Mounted by the
 * root only in the desktop app.
 */
export const UpdateNoticeNoDeps = UpdateNoticeDef.make({
  init: () => ({ version: null, restarting: false, error: null }),
  update: {
    DownloadedUpdate: ($, { version }) => $.evolve({ version }),
    ClickedRestart: ($) =>
      $.evolve({ restarting: true, error: null }).run(
        RestartToUpdate.make().pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: ({ message }) => UpdateNoticeMessage.FailedRestart({ message }),
          }),
        ),
      ),
    FailedRestart: ($, { message }) => $.evolve({ restarting: false, error: message }),
  },
  subscriptions: () => [
    Subscription.make(
      "updates",
      readyUpdates.pipe(Stream.map((version) => UpdateNoticeMessage.DownloadedUpdate({ version }))),
    ),
  ],
  view: (h, { version, restarting, error }) => {
    if (version === null) return h.text("");
    const timerRunning = AsyncResult.getOrElse(h.queries.running, () => null) !== null;
    return h.div
      .attr("role", "status")
      .attr("aria-label", "Update")
      .class("flex items-center gap-3 border-b bg-muted/60 px-4 py-1.5 text-[12px] text-foreground")
      .children(
        h.span(
          timerRunning
            ? `Linday ${version} is ready. Your timer keeps running through the restart.`
            : `Linday ${version} is ready.`,
        ),
        error !== null && h.span.attr("role", "alert").class("text-destructive").children(error),
        Button(h, { variant: "outline", size: "sm", className: "ml-auto h-7 text-[12px]" })
          .disabled(restarting)
          .on("click", UpdateNoticeMessage.ClickedRestart())
          .children("Restart now"),
      );
  },
});

export const UpdateNotice = UpdateNoticeNoDeps.pipe(
  Component.provide([GetRunningTimer.layer, RestartToUpdate.layer.pipe(Layer.provide(AppUpdates.layer)), AppUpdates.layer]),
);
