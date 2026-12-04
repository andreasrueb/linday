import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import type * as View from "@effect/ui/View";
import * as Html from "@effect/ui/html/Html";
import { Dialog } from "@effect/ui-kit/Dialog";
import * as Schema from "effect/Schema";
import { EverhourImport, ImportPreview, ImportStarted } from "@/integrations/everhour/model";
import { importAmount, matchLabel, monthLabel } from "@/lib/everhourImport";
import { formatDate, formatMinutes } from "@/lib/format";
import { BeginEverhourImport, CancelEverhourImport, ImportEverhourMonth, PreviewEverhourImport } from "../io/everhour";
import { Button } from "../ui/Button";
import { DialogContent, DialogTitle } from "../ui/Dialog";
import { Input } from "../ui/Input";

export const EverhourImportDialogMessage = UiSchema.TaggedEnum({
  UpdatedFrom: { from: Schema.String },
  ClickedPreview: {},
  SucceededPreviewEverhourImport: { preview: ImportPreview },
  FailedPreviewEverhourImport: { message: Schema.String },
  ClickedImport: {},
  SucceededBeginEverhourImport: { started: ImportStarted },
  FailedBeginEverhourImport: { message: Schema.String },
  SucceededImportEverhourMonth: { row: EverhourImport },
  FailedImportEverhourMonth: { message: Schema.String },
  ClickedStop: {},
  RequestedCloseDialog: {},
});
export type EverhourImportDialogMessage = typeof EverhourImportDialogMessage.Type;

/** `RequestedClose`: Escape, a press outside, the close button or Close. The parent stops drawing the dialog. */
export const EverhourImportDialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} });

const Step = Schema.Literals(["pick", "previewing", "preview", "importing", "finished"]);

const DialogModel = Schema.Struct({
  step: Step,
  from: Schema.String,
  preview: Schema.NullOr(ImportPreview),
  started: Schema.NullOr(ImportStarted),
  /** The import as its last written month left it. */
  row: Schema.NullOr(EverhourImport),
  /** The user asked to stop: no month starts after the one being written. */
  stopping: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type DialogModel = typeof DialogModel.Type;

const EverhourImportDialogDef = Html.component({
  name: "EverhourImportDialog",
  props: Schema.Struct({ lastDay: Schema.String }),
  model: DialogModel,
  message: EverhourImportDialogMessage,
  events: EverhourImportDialogEvents,
});

type Msg = EverhourImportDialogMessage;
type H = Html.H<Msg>;

/** The first day offered: the first of January of the last day's year, which is never after it. */
const firstOffered = (lastDay: string) => `${lastDay.slice(0, 4)}-01-01`;

const SMALL = "h-7 text-[12px]";

const previewView = (h: H, preview: ImportPreview): View.Children<Msg, never> => [
  h.p
    .class("text-[12px] text-foreground")
    .children(
      preview.days === 0
        ? `Nothing to import from ${formatDate(preview.from)} to ${formatDate(preview.to)}.`
        : `${importAmount(preview)} in ${preview.entries} ${preview.entries === 1 ? "entry" : "entries"}` +
            (preview.newTasks === 0
              ? ""
              : `, up to ${preview.newTasks} new booked ${preview.newTasks === 1 ? "task" : "tasks"}`) +
            ".",
    ),
  preview.tasks.length > 0 &&
    h.ul
      .attr("aria-label", "Everhour tasks")
      .class("flex max-h-56 flex-col divide-y overflow-y-auto rounded border text-[12px]")
      .children(
        ...preview.tasks.map((task) =>
          h.li
            .class("flex flex-col gap-0.5 px-3 py-1.5")
            .children(
              h.span
                .class("flex justify-between gap-3 text-foreground")
                .children(h.span.class("truncate").children(task.everhourTaskName), h.span.children(formatMinutes(task.seconds))),
              h.span.class("text-muted-foreground").children(matchLabel(task.match, task.taskTitle)),
            ),
        ),
      ),
  preview.skippedDays.length > 0 &&
    h.div.class("text-[12px] text-muted-foreground").children(
      h.p.children("Days left as they are:"),
      h.ul
        .attr("aria-label", "Days left as they are")
        .class("list-disc pl-5")
        .children(
          ...preview.skippedDays.map((day) =>
            h.li.children(
              `${formatDate(day.day)}, ${formatMinutes(day.seconds)}: ${
                day.reason === "tracked" ? "Linday has time on this day" : "only time on skipped tasks or none"
              }`,
            ),
          ),
        ),
    ),
  preview.withoutTaskSeconds > 0 &&
    h.p
      .class("text-[12px] text-muted-foreground")
      .children(`${formatMinutes(preview.withoutTaskSeconds)} in Everhour has no task and stays out.`),
];

const progressView = (h: H, model: DialogModel): View.Children<Msg, never> => {
  const started = model.started;
  const total = started?.months.length ?? 0;
  const done = model.row?.monthsDone ?? 0;
  const current = started?.months[done];
  return [
    h.div
      .attr("role", "progressbar")
      .attr("aria-label", "Months imported")
      .attr("aria-valuemin", "0")
      .attr("aria-valuemax", String(total))
      .attr("aria-valuenow", String(done))
      .class("h-1.5 w-full overflow-hidden rounded bg-muted")
      .children(h.div.class("h-full bg-primary").style({ width: `${total === 0 ? 0 : (done / total) * 100}%` })),
    h.p
      .class("text-[12px] text-foreground")
      .children(
        current === undefined
          ? "Starting..."
          : `Importing ${monthLabel(current.from)} (${done + 1} of ${total})${model.stopping ? ", then stopping" : ""}...`,
      ),
    h.p
      .class("text-[12px] text-muted-foreground")
      .children("Closing this window stops the import after the month it is on; what it imported stays."),
    h.div.children(
      Button(h, { variant: "outline", size: "sm", className: SMALL })
        .disabled(model.stopping || model.started === null)
        .on("click", EverhourImportDialogMessage.ClickedStop())
        .children(model.stopping ? "Stopping after this month..." : "Stop after this month"),
    ),
  ];
};

const finishedView = (h: H, model: DialogModel): View.Children<Msg, never> => {
  const row = model.row;
  const done = row?.state === "done";
  const amount = row === null ? "nothing" : importAmount(row);
  return [
    h.p
      .attr("role", model.error === null ? "status" : "alert")
      .class(model.error === null ? "text-[12px] text-foreground" : "text-[12px] text-destructive")
      .children(
        done
          ? `Imported ${amount} in ${row.entries} ${row.entries === 1 ? "entry" : "entries"}.`
          : `Stopped after ${row?.monthsDone ?? 0} of ${model.started?.months.length ?? 0} months, with ${amount} imported.` +
              (model.error === null ? "" : ` ${model.error}`),
      ),
    h.p.class("text-[12px] text-muted-foreground").children("Settings lists the import, with Undo."),
    h.div.children(
      Button(h, { size: "sm", className: SMALL })
        .on("click", EverhourImportDialogMessage.RequestedCloseDialog())
        .children("Close"),
    ),
  ];
};

const pickView = (h: H, model: DialogModel, lastDay: string): View.Children<Msg, never> => {
  const canPreview = model.from !== "" && model.from <= lastDay && model.step !== "previewing";
  return [
    h.p
      .class("text-[12px] text-muted-foreground")
      .children(
        "Everhour keeps only a total per task and day. The import places each day's totals on the clock: from your usual start, task after task, around your usual break. " +
          `It fills the days up to ${formatDate(lastDay)}, before Linday has time of its own and before the days it reads from Everhour by itself, and leaves any day with time in Linday as it is. Nothing is sent to Everhour.`,
      ),
    h.p
      .class("text-[12px] text-muted-foreground")
      .children(
        "To keep a copy of your data from right before, export it first (Export & Import in Settings). You can undo an import in Settings.",
      ),
    h.label.class("flex flex-wrap items-center gap-2 text-[12px] text-foreground").children(
      "First day",
      Input(h, { className: "h-8 w-40 text-[12px]" })
        .attr("type", "date")
        .attr("max", lastDay)
        .value(model.from)
        .on("input", ({ value }) => EverhourImportDialogMessage.UpdatedFrom({ from: value })),
      h.span.class("text-muted-foreground").children(`to ${formatDate(lastDay)}`),
    ),
    model.error !== null && h.p.attr("role", "alert").class("text-[12px] text-destructive").children(model.error),
    ...(model.preview === null ? [] : previewView(h, model.preview)),
    h.div.class("flex gap-2").children(
      model.preview === null
        ? Button(h, { size: "sm", className: SMALL })
            .disabled(!canPreview)
            .on("click", EverhourImportDialogMessage.ClickedPreview())
            .children(model.step === "previewing" ? "Reading Everhour..." : "Preview")
        : Button(h, { size: "sm", className: SMALL })
            .disabled(model.preview.days === 0)
            .on("click", EverhourImportDialogMessage.ClickedImport())
            .children("Import"),
    ),
  ];
};

/**
 * "Import history...": pick the first day, preview what would come in
 * (written nothing yet), then import it a month at a time, with the month on
 * screen and a stop between months. Drawn only while open, so each opening
 * starts over.
 */
export const EverhourImportDialogNoDeps = EverhourImportDialogDef.make({
  init: ($) => ({
    step: "pick" as const,
    from: firstOffered($.props.lastDay),
    preview: null,
    started: null,
    row: null,
    stopping: false,
    error: null,
  }),
  update: {
    UpdatedFrom: ($, { from }) =>
      $.model.step === "pick" || $.model.step === "preview"
        ? $.evolve({ from, step: "pick", preview: null, error: null })
        : $.model,
    ClickedPreview: ($) =>
      $.model.from === "" || $.model.step !== "pick"
        ? $.model
        : $.evolve({ step: "previewing", error: null }).run(
            PreviewEverhourImport.make({ from: $.model.from }).pipe(
              Command.match({
                onSuccess: (preview) => EverhourImportDialogMessage.SucceededPreviewEverhourImport({ preview }),
                onFailure: (error) => EverhourImportDialogMessage.FailedPreviewEverhourImport({ message: error.message }),
              }),
            ),
          ),
    SucceededPreviewEverhourImport: ($, { preview }) => $.evolve({ step: "preview", preview }),
    FailedPreviewEverhourImport: ($, { message }) => $.evolve({ step: "pick", error: message }),
    ClickedImport: ($) =>
      $.model.step !== "preview" || $.model.preview === null || $.model.preview.days === 0
        ? $.model
        : $.evolve({ step: "importing", error: null }).run(
            BeginEverhourImport.make({ from: $.model.preview.from }).pipe(
              Command.match({
                onSuccess: (started) => EverhourImportDialogMessage.SucceededBeginEverhourImport({ started }),
                onFailure: (error) => EverhourImportDialogMessage.FailedBeginEverhourImport({ message: error.message }),
              }),
            ),
          ),
    SucceededBeginEverhourImport: ($, { started }) =>
      $.evolve({ started }).run(
        ImportEverhourMonth.make({ importId: started.id }).pipe(
          Command.match({
            onSuccess: (row) => EverhourImportDialogMessage.SucceededImportEverhourMonth({ row }),
            onFailure: (error) => EverhourImportDialogMessage.FailedImportEverhourMonth({ message: error.message }),
          }),
        ),
      ),
    FailedBeginEverhourImport: ($, { message }) => $.evolve({ step: "preview", error: message }),
    // The next month, unless the import is over or the user asked to stop.
    SucceededImportEverhourMonth: ($, { row }) => {
      if (row.state !== "running" || row.monthsDone >= row.monthsTotal) return $.evolve({ row, step: "finished" });
      if ($.model.stopping) return $.evolve({ row, step: "finished" }).run(CancelEverhourImport.make({ importId: row.id }));
      return $.evolve({ row }).run(
        ImportEverhourMonth.make({ importId: row.id }).pipe(
          Command.match({
            onSuccess: (next) => EverhourImportDialogMessage.SucceededImportEverhourMonth({ row: next }),
            onFailure: (error) => EverhourImportDialogMessage.FailedImportEverhourMonth({ message: error.message }),
          }),
        ),
      );
    },
    FailedImportEverhourMonth: ($, { message }) => $.evolve({ step: "finished", error: message }),
    ClickedStop: ($) => ($.model.step === "importing" ? $.evolve({ stopping: true }) : $.model),
    RequestedCloseDialog: ($) => $.emit(EverhourImportDialogEvents.RequestedClose()),
  },
  view: (h, model) =>
    Dialog(h, {
      props: { open: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => EverhourImportDialogMessage.RequestedCloseDialog(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogContent(h, dialog, {
          className: "max-w-xl gap-3",
          children: [
            DialogTitle(h, dialog, "text-[15px]").children("Import history from Everhour"),
            ...(model.step === "importing"
              ? progressView(h, model)
              : model.step === "finished"
                ? finishedView(h, model)
                : pickView(h, model, h.props.lastDay)),
          ],
        }) ?? h.text(""),
    }),
});

export const EverhourImportDialog = EverhourImportDialogNoDeps.pipe(
  Component.provide([
    PreviewEverhourImport.layer,
    BeginEverhourImport.layer,
    ImportEverhourMonth.layer,
    CancelEverhourImport.layer,
  ]),
);
