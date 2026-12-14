import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlFiles from "effect/ui/html/HtmlFiles";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ImportResult, Snapshot } from "@/data/Admin";
import { snapshotFromDatabaseFile } from "@/data/databaseFile";
import { SnapshotInvalid } from "@/data/errors";
import type { TableName } from "@/data/schema";
import { Admin } from "@/data/services";
import {
  canApply,
  CONFIRM_WORD,
  errorMessage,
  IMPORT_IDLE,
  type ImportEvent,
  ImportFailure,
  importFailure,
  type ImportStage,
  ImportStep,
  importUpdate,
} from "@/lib/importSteps";
import { ImportSnapshot } from "../io/admin";
import { ReloadPage } from "../app/reload";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { AlertTriangle, Check, Download, FileJson, Upload } from "../ui/icons";
import { Input } from "../ui/Input";

const ExportImportCardMessage = UiSchema.TaggedEnum({
  ClickedExport: {},
  SucceededExport: { exportedAtMs: Schema.Int },
  FailedExport: { message: Schema.String },
  ClickedChooseFile: {},
  OpenedPicker: {},
  ChoseFile: { files: Schema.Array(Schema.instanceOf(File)) },
  SucceededReadFile: { fileName: Schema.String, snapshot: Snapshot },
  ClickedPreview: {},
  SucceededPreview: { result: ImportResult },
  ClickedApply: {},
  TypedConfirm: { text: Schema.String },
  ClickedConfirm: {},
  SucceededImport: { result: ImportResult },
  FailedStage: { failure: ImportFailure },
  ClickedReset: {},
  ClickedReload: {},
});
export type ExportImportCardMessage = typeof ExportImportCardMessage.Type;

/**
 * Exports the database as a JSON backup and offers it as a download under
 * `fileName`; answers with the time the backup was taken, or why it failed.
 */
class ExportBackup extends Command.Service<ExportBackup>()("settings/ExportBackup", {
  args: { fileName: Schema.String },
  success: ExportImportCardMessage,
}) {
  static readonly layer = this.toLayer(
    Admin.useSync((admin) =>
      Effect.fn("ExportBackup")(
        function* ({ fileName }: { readonly fileName: string }) {
          const { json, exportedAtMs } = yield* admin.exportJson;
          yield* HtmlFiles.download(new File([json], fileName, { type: "application/json" }));
          return ExportImportCardMessage.SucceededExport({ exportedAtMs });
        },
        Effect.catchDefect((defect) =>
          Effect.succeed(ExportImportCardMessage.FailedExport({ message: errorMessage(defect, "Export failed") })),
        ),
      ),
    ),
  );
}

/**
 * Reads a chosen backup file and parses it; every problem is listed in the
 * error. A `.sqlite` file is a database copy the desktop app saved before an
 * update (`snapshotFromDatabaseFile`).
 */
class ReadBackup extends Command.Service<ReadBackup>()("settings/ReadBackup", {
  args: { file: Schema.instanceOf(File) },
  success: Snapshot,
  error: Schema.Union([SnapshotInvalid, Schema.instanceOf(HtmlFiles.FileReadError)]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const zone = yield* DateTime.CurrentTimeZone;
      return Effect.fn("ReadBackup")(function* ({ file }: { readonly file: File }) {
        if (file.name.endsWith(".sqlite")) {
          const bytes = yield* HtmlFiles.readAsBytes(file);
          return yield* snapshotFromDatabaseFile(bytes).pipe(Effect.provideService(DateTime.CurrentTimeZone, zone));
        }
        return yield* admin.parseSnapshot(yield* HtmlFiles.readAsText(file));
      });
    }),
  );
}

const ExportImportCardDef = Html.component({
  name: "ExportImportCard",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    exportedAtMs: Schema.NullOr(Schema.Int),
    exportError: Schema.NullOr(Schema.String),
    importState: ImportStep,
  }),
  message: ExportImportCardMessage,
  restore: (model) => ({
    ...model,
    importState: model.importState.step === "importing" ? IMPORT_IDLE : model.importState,
  }),
});

const FileField = Html.ref("BackupFile", "input");

/** The message for a failure `during` a stage, as `importFailure` reads it. */
const failed = (during: ImportStage) => (error: unknown) =>
  ExportImportCardMessage.FailedStage({ failure: importFailure(error, during) });

/** The import's next step after `event`. */
const next = (model: { readonly importState: ImportStep }, event: ImportEvent) => ({
  importState: importUpdate(model.importState, event),
});

const OUTLINE = { variant: "outline", size: "sm" } as const;
const GHOST = { variant: "ghost", size: "sm" } as const;

/** The time the export was taken, as the card shows it ("Exported at 9:30:12 AM"). */
const exportedAtText = (exportedAtMs: number): string =>
  DateTime.format(DateTime.makeZonedUnsafe(exportedAtMs, { timeZone: DateTime.zoneMakeLocal() }), {
    timeStyle: "medium",
  });

const importView = (h: Html.H<ExportImportCardMessage>, state: ImportStep) => {
  switch (state.step) {
    case "idle":
      return Button(h, { ...OUTLINE, className: "gap-1.5 text-[12px]" })
        .on("click", ExportImportCardMessage.ClickedChooseFile())
        .children(Icon(h, Upload, "size-3.5"), "Choose File");
    case "file_selected":
      return h.div.class("flex flex-col gap-2").children(
        h.div
          .class("flex items-center gap-2 text-[12px] text-foreground")
          .children(Icon(h, FileJson, "size-3.5 text-blue-500"), state.fileName),
        h.div.class("flex gap-2").children(
          Button(h, { ...OUTLINE, className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedPreview())
            .children("Preview Import"),
          Button(h, { ...GHOST, className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedReset())
            .children("Cancel"),
        ),
      );
    case "validation_errors":
      return h.div.class("flex flex-col gap-2").children(
        h.div
          .class("flex items-center gap-1.5 text-[12px] font-medium text-destructive")
          .children(Icon(h, AlertTriangle, "size-3.5"), "Validation failed"),
        h.ul
          .class("ml-5 list-disc text-[11px] text-destructive")
          .children(state.errors.map((error, i) => h.li.key(String(i)).children(error))),
        Button(h, { ...GHOST, className: "w-fit text-[12px]" })
          .on("click", ExportImportCardMessage.ClickedReset())
          .children("Try Again"),
      );
    case "previewing":
      return h.div.class("flex flex-col gap-3").children(
        h.p.class("text-[12px] font-medium text-foreground").children("Dry Run Summary"),
        h.div.class("overflow-hidden rounded border text-[11px]").children(
          h.table.class("w-full").children(
            h.thead.children(
              h.tr
                .class("border-b bg-muted/50")
                .children(
                  h.th.class("px-3 py-1.5 text-left font-medium").children("Table"),
                  h.th.class("px-3 py-1.5 text-right font-medium").children("Delete"),
                  h.th.class("px-3 py-1.5 text-right font-medium").children("Insert"),
                ),
            ),
            h.tbody.children(
              (Object.keys(state.result.insertedCounts) as TableName[]).map((table) =>
                h.tr
                  .key(table)
                  .class("border-b last:border-b-0")
                  .children(
                    h.td.class("px-3 py-1.5 font-mono").children(table),
                    h.td.class("px-3 py-1.5 text-right text-red-500").children(`-${state.result.deletedCounts[table] ?? 0}`),
                    h.td.class("px-3 py-1.5 text-right text-green-500").children(`+${state.result.insertedCounts[table] ?? 0}`),
                  ),
              ),
            ),
          ),
        ),
        h.div.class("flex gap-2").children(
          Button(h, { variant: "destructive", size: "sm", className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedApply())
            .children("Apply Import"),
          Button(h, { ...GHOST, className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedReset())
            .children("Cancel"),
        ),
      );
    case "confirming":
      return h.div.class("flex flex-col gap-3").children(
        h.div.class("rounded border border-destructive/30 bg-destructive/5 p-3").children(
          h.p
            .class("text-[12px] font-medium text-destructive")
            .children(`This will permanently replace all data. Type ${CONFIRM_WORD} to confirm.`),
          h.div.class("mt-2 flex gap-2").children(
            Input(h, { className: "h-8 max-w-[200px] text-[12px]" })
              .attr("placeholder", `Type ${CONFIRM_WORD}`)
              .value(state.confirmText)
              .on("input", ({ value }) => ExportImportCardMessage.TypedConfirm({ text: value })),
            Button(h, { variant: "destructive", size: "sm", className: "text-[12px]" })
              .disabled(!canApply(state))
              .on("click", ExportImportCardMessage.ClickedConfirm())
              .children("Confirm"),
            Button(h, { ...GHOST, className: "text-[12px]" })
              .on("click", ExportImportCardMessage.ClickedReset())
              .children("Cancel"),
          ),
        ),
      );
    case "importing":
      return h.p.class("text-[12px] text-muted-foreground").children("Importing...");
    case "done":
      return h.div.class("flex flex-col gap-2").children(
        h.div
          .class("flex items-center gap-1.5 text-[12px] font-medium text-green-600")
          .children(Icon(h, Check, "size-3.5"), "Import completed successfully"),
        h.p.class("text-[11px] text-muted-foreground").children("Reload to see the imported data."),
        h.div.class("flex gap-2").children(
          Button(h, { ...OUTLINE, className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedReload())
            .children("Reload"),
          Button(h, { ...GHOST, className: "text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedReset())
            .children("Done"),
        ),
      );
    case "error":
      return h.div.class("flex flex-col gap-2").children(
        h.div
          .class("flex items-center gap-1.5 text-[12px] font-medium text-destructive")
          .children(Icon(h, AlertTriangle, "size-3.5"), state.message),
        Button(h, { ...GHOST, className: "w-fit text-[12px]" })
          .on("click", ExportImportCardMessage.ClickedReset())
          .children("Try Again"),
      );
  }
};

/**
 * Backup and restore: the database as a JSON download, and a backup read back
 * after a preview of what it replaces and typing REPLACE
 * (`lib/importSteps.ts`).
 */
const ExportImportCardNoDeps = ExportImportCardDef.make({
  init: () => ({ exportedAtMs: null, exportError: null, importState: IMPORT_IDLE }),
  update: {
    ClickedExport: ($) =>
      $.evolve({ exportError: null }).run(ExportBackup.make({ fileName: `linday-backup-${$.props.today}.json` })),
    SucceededExport: ($, { exportedAtMs }) => $.evolve({ exportedAtMs }),
    FailedExport: ($, { message }) => $.evolve({ exportedAtMs: null, exportError: message }),
    // The browser's file chooser, opened through the hidden file input as a click on it would.
    ClickedChooseFile: ($) => $.run(HtmlCommand.showPicker(FileField, () => ExportImportCardMessage.OpenedPicker())),
    OpenedPicker: ($) => $.model,
    ChoseFile: ($, { files }) => {
      const file = files[0];
      if (file === undefined) return $.model;
      return $.run(
        ReadBackup.make({ file }).pipe(
          Command.match({
            onSuccess: (snapshot) => ExportImportCardMessage.SucceededReadFile({ fileName: file.name, snapshot }),
            onFailure: failed("read"),
          }),
        ),
      );
    },
    SucceededReadFile: ($, { fileName, snapshot }) => $.evolve(next($.model, { _tag: "FileRead", fileName, snapshot })),
    ClickedPreview: ($) => {
      const state = $.model.importState;
      if (state.step !== "file_selected") return $.model;
      return $.run(
        ImportSnapshot.make({ snapshot: state.snapshot, dryRun: true }).pipe(
          Command.match({
            onSuccess: (result) => ExportImportCardMessage.SucceededPreview({ result }),
            // The backup breaks a rule (e.g. overlapping time): list every problem.
            onFailure: failed("preview"),
          }),
        ),
      );
    },
    SucceededPreview: ($, { result }) => $.evolve(next($.model, { _tag: "Previewed", result })),
    ClickedApply: ($) => $.evolve(next($.model, { _tag: "ConfirmStarted" })),
    TypedConfirm: ($, { text }) => $.evolve(next($.model, { _tag: "ConfirmTyped", text })),
    ClickedConfirm: ($) => {
      const state = $.model.importState;
      if (state.step !== "confirming" || !canApply(state)) return $.model;
      return $.evolve(next($.model, { _tag: "Applied" })).run(
        ImportSnapshot.make({ snapshot: state.snapshot, dryRun: false }).pipe(
          Command.match({
            onSuccess: (result) => ExportImportCardMessage.SucceededImport({ result }),
            onFailure: failed("import"),
          }),
        ),
      );
    },
    SucceededImport: ($, { result }) => $.evolve(next($.model, { _tag: "Imported", result })),
    FailedStage: ($, { failure }) => $.evolve(next($.model, failure)),
    ClickedReset: ($) => $.evolve(next($.model, { _tag: "Reset" })),
    ClickedReload: ($) => $.run(ReloadPage.make()),
  },
  view: (h, { exportedAtMs, exportError, importState }) =>
    h.div.class("rounded-lg border bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-foreground").children("Export & Import"),
      h.div.class("mt-4").children(
        h.p.class("text-[12px] font-medium text-foreground").children("Export Data"),
        h.p
          .class("mt-1 text-[12px] text-muted-foreground")
          .children(
            "Includes task links, Linear preferences, and Everhour daily totals and time off. API keys are excluded. Reconnect the same accounts after a fresh install.",
          ),
        h.div.class("mt-3 flex items-center gap-3").children(
          Button(h, { ...OUTLINE, className: "gap-1.5 text-[12px]" })
            .on("click", ExportImportCardMessage.ClickedExport())
            .children(Icon(h, Download, "size-3.5"), "Export JSON"),
          exportedAtMs !== null &&
            h.span
              .class("flex items-center gap-1 text-[11px] text-muted-foreground")
              .children(Icon(h, Check, "size-3 text-green-500"), `Exported at ${exportedAtText(exportedAtMs)}`),
          exportError !== null &&
            h.span
              .attr("role", "alert")
              .class("flex items-center gap-1 text-[11px] text-destructive")
              .children(Icon(h, AlertTriangle, "size-3"), exportError),
        ),
      ),
      h.div.class("my-5 border-t"),
      h.div.children(
        h.p.class("text-[12px] font-medium text-foreground").children("Import Data"),
        h.p
          .class("mt-1 text-[12px] text-muted-foreground")
          .children(
            "Restore data from a previously exported JSON backup, or from a data file (.sqlite) the desktop app saved before an update. This will replace all existing data.",
          ),
        h.input
          .ref(FileField)
          .attrs({ type: "file", accept: ".json,.sqlite" })
          .class("hidden")
          // Emptied after each choice, so choosing the same file again (after Cancel) reads it again.
          .value("")
          .on("change", ({ files }) => ExportImportCardMessage.ChoseFile({ files })),
        h.div.class("mt-3").children(importView(h, importState)),
      ),
    ),
});

export const ExportImportCard = ExportImportCardNoDeps.pipe(
  Component.provide([ExportBackup.layer, ReadBackup.layer, ImportSnapshot.layer]),
);
