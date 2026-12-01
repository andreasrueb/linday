import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { pageSessionStorage, requestUpdateWithoutCopy } from "@/data/launchRequest";
import { desktop } from "@/lib/desktop";
import {
  OpenFailureKind,
  offersUpdateWithoutCopy,
  openFailureText,
  WITHOUT_COPY_WORD,
  withoutCopyRiskText,
} from "@/lib/openFailure";
import { ReloadPage } from "../app/reload";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

export const OpenFailureMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
  ClickedShowDataFolder: {},
  FailedShowDataFolder: { message: Schema.String },
  CompletedReadBackups: { newestDay: Schema.NullOr(Schema.String) },
  ClickedUpdateWithoutCopy: {},
  TypedConfirmWord: { text: Schema.String },
  ClickedCancelWithoutCopy: {},
  ClickedConfirmWithoutCopy: {},
  FailedUpdateWithoutCopy: { message: Schema.String },
});
export type OpenFailureMessage = typeof OpenFailureMessage.Type;

/**
 * Reveals the desktop app's data directory in Finder. It runs while the data
 * services failed to open, so it calls the desktop bridge, not a service.
 */
export const ShowDataFolder = Command.make("app/ShowDataFolder", {}, () =>
  Effect.tryPromise(() => desktop?.showFolder("data") ?? Promise.resolve()).pipe(
    Effect.as(Component.noop),
    Effect.catch(() =>
      Effect.succeed(OpenFailureMessage.FailedShowDataFolder({ message: "The data folder could not be shown." })),
    ),
  ),
);

/**
 * The newest daily backup of the desktop app, from the desktop bridge. A read
 * that fails (the disk that refused the copy may refuse this too) names none.
 */
export const ReadNewestBackup = Command.make("app/ReadNewestBackup", {}, () =>
  Effect.tryPromise(() => desktop?.backupStatus() ?? Promise.resolve(null)).pipe(
    Effect.map((status) => OpenFailureMessage.CompletedReadBackups({ newestDay: status?.days[0] ?? null })),
    Effect.catch(() => Effect.succeed(OpenFailureMessage.CompletedReadBackups({ newestDay: null }))),
  ),
);

/**
 * Reloads the page with the request to update the data without the copy
 * before it; the next launch reads and removes it (`launchRequest.ts`).
 */
export const UpdateWithoutCopy = Command.make("app/UpdateWithoutCopy", {}, () =>
  Effect.try(() => {
    const storage = pageSessionStorage();
    if (storage === undefined) throw new Error("no session storage");
    requestUpdateWithoutCopy(storage);
    window.location.reload();
  }).pipe(
    Effect.as(Component.noop),
    Effect.catch(() =>
      Effect.succeed(OpenFailureMessage.FailedUpdateWithoutCopy({ message: "The update without a copy could not be started." })),
    ),
  ),
);

const OpenFailureDef = Html.component({
  name: "OpenFailure",
  props: Schema.Struct({
    kind: OpenFailureKind,
    /** The first line of the cause, shown small for a bug report. */
    reason: Schema.String,
    inDesktop: Schema.Boolean,
  }),
  model: Schema.Struct({
    folderError: Schema.NullOr(Schema.String),
    /** The newest daily backup's day, named as the fallback for an update without a copy. */
    newestBackup: Schema.NullOr(Schema.String),
    /** What the user typed to update without a copy; `null` until they ask to. */
    confirmText: Schema.NullOr(Schema.String),
    updateError: Schema.NullOr(Schema.String),
  }),
  message: OpenFailureMessage,
});

/**
 * The screen when the data cannot be opened: why, as far as the error tells
 * (`openFailureOf`), and what the user can do. It offers Retry and, in the
 * desktop app, the data folder; never a reset: the data stays as it is.
 * When only the copy before an update could not be saved, it also offers to
 * update without it, for this launch, once the user typed `WITHOUT_COPY_WORD`.
 */
export const OpenFailure = OpenFailureDef.make({
  init: ($) => {
    const started = $.set({ folderError: null, newestBackup: null, confirmText: null, updateError: null });
    return offersUpdateWithoutCopy($.props.kind) && $.props.inDesktop ? started.run(ReadNewestBackup.make()) : started;
  },
  update: {
    ClickedRetry: ($) => $.run(ReloadPage.make()),
    ClickedShowDataFolder: ($) => $.evolve({ folderError: null }).run(ShowDataFolder.make()),
    FailedShowDataFolder: ($, { message }) => $.evolve({ folderError: message }),
    CompletedReadBackups: ($, { newestDay }) => $.evolve({ newestBackup: newestDay }),
    ClickedUpdateWithoutCopy: ($) => $.evolve({ confirmText: "", updateError: null }),
    TypedConfirmWord: ($, { text }) => ($.model.confirmText === null ? $.model : $.evolve({ confirmText: text })),
    ClickedCancelWithoutCopy: ($) => $.evolve({ confirmText: null, updateError: null }),
    // The button is disabled until the word matches; the update checks it again.
    ClickedConfirmWithoutCopy: ($) =>
      $.model.confirmText === WITHOUT_COPY_WORD ? $.evolve({ updateError: null }).run(UpdateWithoutCopy.make()) : $.model,
    FailedUpdateWithoutCopy: ($, { message }) => $.evolve({ updateError: message }),
  },
  view: (h, { folderError, newestBackup, confirmText, updateError }) => {
    const { kind, reason, inDesktop } = h.props;
    const offers = offersUpdateWithoutCopy(kind);
    return h.div
      .attr("role", "alert")
      .class("flex h-screen flex-col items-center justify-center gap-3 text-[13px]")
      .children(
        h.p.class("font-medium").children("Your data could not be loaded."),
        h.p.class("max-w-md text-center text-muted-foreground").children(openFailureText(kind, inDesktop)),
        h.p.class("max-w-md text-center text-[11px] text-muted-foreground/70").children(reason),
        h.div.class("flex gap-2").children(
          // Retrying cannot open data from a newer version.
          kind !== "newer" && Button(h, { size: "sm" }).on("click", OpenFailureMessage.ClickedRetry()).children("Retry"),
          inDesktop &&
            kind !== "elsewhere" &&
            Button(h, { size: "sm", variant: "outline" })
              .on("click", OpenFailureMessage.ClickedShowDataFolder())
              .children("Show data folder"),
          offers &&
            confirmText === null &&
            Button(h, { size: "sm", variant: "ghost", className: "text-muted-foreground" })
              .on("click", OpenFailureMessage.ClickedUpdateWithoutCopy())
              .children("Update without a copy"),
        ),
        folderError !== null && h.p.class("text-[12px] text-destructive").children(folderError),
        offers &&
          confirmText !== null &&
          h.div.class("flex max-w-md flex-col gap-2 rounded border border-destructive/30 bg-destructive/5 p-3").children(
            h.p
              .class("text-[12px] text-destructive")
              .children(`${withoutCopyRiskText(newestBackup)} Type ${WITHOUT_COPY_WORD} to confirm.`),
            h.div.class("flex gap-2").children(
              Input(h, { className: "h-8 max-w-[200px] text-[12px]" })
                .attr("aria-label", `Type ${WITHOUT_COPY_WORD} to confirm`)
                .attr("placeholder", `Type ${WITHOUT_COPY_WORD}`)
                .value(confirmText)
                .on("input", ({ value }) => OpenFailureMessage.TypedConfirmWord({ text: value })),
              Button(h, { variant: "destructive", size: "sm", className: "text-[12px]" })
                .disabled(confirmText !== WITHOUT_COPY_WORD)
                .on("click", OpenFailureMessage.ClickedConfirmWithoutCopy())
                .children("Update without a copy"),
              Button(h, { variant: "ghost", size: "sm", className: "text-[12px]" })
                .on("click", OpenFailureMessage.ClickedCancelWithoutCopy())
                .children("Cancel"),
            ),
            updateError !== null && h.p.class("text-[12px] text-destructive").children(updateError),
          ),
      );
  },
});
