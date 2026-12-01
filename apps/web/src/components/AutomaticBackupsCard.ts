import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { BackupStatus } from "@/data/backups";
import { ReadBackupStatus, ShowBackupsFolder } from "../io/backups";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { FolderOpen } from "../ui/icons";

export const AutomaticBackupsCardMessage = UiSchema.TaggedEnum({
  CompletedReadStatus: { status: Schema.NullOr(BackupStatus) },
  FailedBackups: { message: Schema.String },
  ClickedShowFolder: {},
});
export type AutomaticBackupsCardMessage = typeof AutomaticBackupsCardMessage.Type;

const AutomaticBackupsCardDef = Html.component({
  name: "AutomaticBackupsCard",
  model: Schema.Struct({
    /** `undefined` until read; `null` in the browser build, which writes no backups. */
    status: Schema.UndefinedOr(Schema.NullOr(BackupStatus)),
    error: Schema.NullOr(Schema.String),
  }),
  message: AutomaticBackupsCardMessage,
});

const readStatus = ReadBackupStatus.make().pipe(
  Command.match({
    onSuccess: (status) => AutomaticBackupsCardMessage.CompletedReadStatus({ status }),
    onFailure: ({ message }) => AutomaticBackupsCardMessage.FailedBackups({ message }),
  }),
);

/** When a backup was written, as the card shows it ("Dec 1, 2026, 9:30 AM"), in the zone of the moment. */
const writtenAtText = (ms: number): string =>
  DateTime.format(DateTime.makeZonedUnsafe(ms, { timeZone: DateTime.zoneMakeLocal() }), {
    dateStyle: "medium",
    timeStyle: "short",
  });

/**
 * The desktop app's automatic backups, under Export & Import: when the last
 * one was written, and its folder. A backup is restored with the import above.
 */
export const AutomaticBackupsCardNoDeps = AutomaticBackupsCardDef.make({
  init: ($) => $.set({ status: undefined, error: null }).run(readStatus),
  update: {
    CompletedReadStatus: ($, { status }) => $.evolve({ status }),
    FailedBackups: ($, { message }) => $.evolve({ error: message }),
    ClickedShowFolder: ($) =>
      $.evolve({ error: null }).run(
        ShowBackupsFolder.make().pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: ({ message }) => AutomaticBackupsCardMessage.FailedBackups({ message }),
          }),
        ),
      ),
  },
  view: (h, { status, error }) =>
    h.div.class("rounded-lg border bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-foreground").children("Automatic Backups"),
      status === null
        ? h.p
            .class("mt-1 text-[12px] text-muted-foreground")
            .children("Automatic backups are made only in the desktop app. Here, export your data above.")
        : h.div.children(
            h.p
              .class("mt-1 text-[12px] text-muted-foreground")
              .children(
                "Once a day the desktop app saves the same backup as Export JSON, and keeps the last 14. Before it updates your data for a new version, it also saves a copy of the data file (.sqlite). Restore either with Import Data above.",
              ),
            h.div.class("mt-3 flex items-center gap-3").children(
              Button(h, { variant: "outline", size: "sm", className: "gap-1.5 text-[12px]" })
                .on("click", AutomaticBackupsCardMessage.ClickedShowFolder())
                .children(Icon(h, FolderOpen, "size-3.5"), "Show Backups Folder"),
              status !== undefined &&
                h.span
                  .attr("role", "status")
                  .class("text-[11px] text-muted-foreground")
                  .children(
                    status.lastWrittenAtMs === null
                      ? "No automatic backup yet."
                      : `Last automatic backup: ${writtenAtText(status.lastWrittenAtMs)}`,
                  ),
            ),
          ),
      error !== null && h.p.attr("role", "alert").class("mt-2 text-[11px] text-destructive").children(error),
    ),
});

export const AutomaticBackupsCard = AutomaticBackupsCardNoDeps.pipe(
  Component.provide([ReadBackupStatus.layer, ShowBackupsFolder.layer]),
);
