import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { importSummary, undoWarning } from "@/lib/everhourImport";
import { GetEverhourImports, UndoEverhourImport } from "../io/everhour";
import { Button } from "../ui/Button";
import { EverhourImportDialog } from "./EverhourImportDialog";

export const EverhourHistoryMessage = UiSchema.TaggedEnum({
  ClickedImportHistory: {},
  RequestedCloseImport: {},
  ClickedUndo: { importId: Schema.String },
  ClickedConfirmUndo: {},
  ClickedCancelUndo: {},
  SucceededUndoEverhourImport: {},
  FailedUndoEverhourImport: { message: Schema.String },
});
export type EverhourHistoryMessage = typeof EverhourHistoryMessage.Type;

const EverhourHistoryDef = Html.component({
  name: "EverhourHistory",
  props: Schema.Struct({}),
  model: Schema.Struct({
    importing: Schema.Boolean,
    /** The import whose Undo waits for a confirmation. */
    confirming: Schema.NullOr(Schema.String),
    undoError: Schema.NullOr(Schema.String),
  }),
  message: EverhourHistoryMessage,
  queries: { imports: { query: GetEverhourImports, args: () => ({}) } },
});

const SMALL = "h-7 text-[12px]";

/**
 * Everhour's past days in Linday: "Import history..." opens the import, and
 * each import is listed with Undo, which says what it removes first.
 */
export const EverhourHistoryNoDeps = EverhourHistoryDef.make({
  init: () => ({ importing: false, confirming: null, undoError: null }),
  update: {
    ClickedImportHistory: ($) => $.evolve({ importing: true }),
    RequestedCloseImport: ($) => $.evolve({ importing: false }),
    ClickedUndo: ($, { importId }) => $.evolve({ confirming: importId, undoError: null }),
    ClickedCancelUndo: ($) => $.evolve({ confirming: null }),
    ClickedConfirmUndo: ($) =>
      $.model.confirming === null
        ? $.model
        : $.run(
            UndoEverhourImport.make({ importId: $.model.confirming }).pipe(
              Command.match({
                onSuccess: () => EverhourHistoryMessage.SucceededUndoEverhourImport(),
                onFailure: (error) => EverhourHistoryMessage.FailedUndoEverhourImport({ message: error.message }),
              }),
            ),
          ),
    SucceededUndoEverhourImport: ($) => $.evolve({ confirming: null }),
    FailedUndoEverhourImport: ($, { message }) => $.evolve({ undoError: message }),
  },
  view: (h, model) => {
    const loaded = AsyncResult.getOrElse(h.queries.imports, () => null);
    const undoing = h.isRunning(UndoEverhourImport);
    return h.section
      .attr("aria-label", "Everhour history")
      .class("flex flex-col gap-2")
      .children(
        h.h4.class("text-[12px] font-medium text-foreground").children("History"),
        h.p
          .class("text-[12px] text-muted-foreground")
          .children(
            "Bring in Everhour's time of the days before Linday had any, placed on the clock by your work schedule. After you restore a backup, an import can no longer be undone as one: its entries stay.",
          ),
        h.div.children(
          Button(h, { variant: "outline", size: "sm", className: SMALL })
            .disabled(loaded === null)
            .on("click", EverhourHistoryMessage.ClickedImportHistory())
            .children("Import history..."),
        ),
        loaded !== null &&
          loaded.imports.length > 0 &&
          h.ul
            .attr("aria-label", "Imports")
            .class("flex flex-col divide-y rounded border text-[12px]")
            .children(
              ...loaded.imports.map((row) =>
                h.li
                  .key(row.id)
                  .class("flex flex-col gap-2 px-3 py-2")
                  .children(
                    h.div.class("flex items-center justify-between gap-3").children(
                      h.span.class("text-foreground").children(importSummary(row)),
                      model.confirming !== row.id &&
                        Button(h, { variant: "ghost", size: "sm", className: SMALL })
                          .attr("aria-label", `Undo the import ${importSummary(row)}`)
                          .on("click", EverhourHistoryMessage.ClickedUndo({ importId: row.id }))
                          .children("Undo"),
                    ),
                    model.confirming === row.id &&
                      h.div.class("flex flex-col gap-2 rounded border border-destructive/30 bg-destructive/5 p-2").children(
                        h.p.class("text-foreground").children(undoWarning(row)),
                        model.undoError !== null && h.p.attr("role", "alert").class("text-destructive").children(model.undoError),
                        h.div.class("flex gap-2").children(
                          Button(h, { variant: "destructive", size: "sm", className: SMALL })
                            .disabled(undoing)
                            .on("click", EverhourHistoryMessage.ClickedConfirmUndo())
                            .children(undoing ? "Undoing..." : "Undo import"),
                          Button(h, { variant: "ghost", size: "sm", className: SMALL })
                            .on("click", EverhourHistoryMessage.ClickedCancelUndo())
                            .children("Keep it"),
                        ),
                      ),
                  ),
              ),
            ),
        model.importing &&
          loaded !== null &&
          EverhourImportDialog(h, {
            props: { lastDay: loaded.lastDay },
            onEmit: { RequestedClose: () => EverhourHistoryMessage.RequestedCloseImport() },
          }),
      );
  },
});

export const EverhourHistory = EverhourHistoryNoDeps.pipe(
  Component.provide([GetEverhourImports.layer, UndoEverhourImport.layer]),
);
