import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { BalanceCorrection, type BalanceStart } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EARLIEST_DAY, formatBalance } from "@/lib/balance";
import { correctionToSave } from "@/lib/balanceForms";
import { formatDate } from "@/lib/format";
import { addDays } from "@/lib/time";
import { GetBalance, GetTimeOff, GetWorkSchedules, SaveCorrection } from "../io/schedule";
import { ignoreRefusal, RunCommand } from "../io/tasks";
import { Button } from "../ui/Button";
import { BalanceStartForm } from "./BalanceStartForm";
import { compactFieldClass } from "../ui/Input";

const describeStart = (start: BalanceStart): string =>
  start.openingMinutes === 0 && start.note === null
    ? `At 0 on ${formatDate(start.firstDay)}`
    : `${formatBalance(start.openingMinutes)} at the end of ${formatDate(addDays(start.firstDay, -1))}${
        start.note === null ? "" : `, from ${start.note}`
      }`;

// ---------------------------------------------------------------------------
// A correction's form.
// ---------------------------------------------------------------------------

const CorrectionFormMessage = UiSchema.TaggedEnum({
  UpdatedDay: { value: Schema.String },
  UpdatedHours: { value: Schema.String },
  UpdatedNote: { value: Schema.String },
  Submitted: {},
  ClickedCancel: {},
  SucceededSave: {},
  FailedSave: {},
});
export type CorrectionFormMessage = typeof CorrectionFormMessage.Type;

/** `Done`: saved, or Cancel. */
export const CorrectionFormEvents = UiSchema.TaggedEnum({ Done: {} });

/** Open with why the last save was refused, or saving: a new correction gets a new id on each save. */
const CorrectionStatus = Schema.Union([
  Schema.TaggedStruct("Editing", { error: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Saving", {}),
]);

const CorrectionFormDef = Html.component({
  name: "CorrectionForm",
  props: Schema.Struct({ correction: Schema.NullOr(BalanceCorrection), today: Schema.String }),
  model: Schema.Struct({
    day: Schema.String,
    hours: Schema.String,
    note: Schema.String,
    status: CorrectionStatus,
  }),
  message: CorrectionFormMessage,
  events: CorrectionFormEvents,
});

/** A correction's day, hours (signed) and reason; Save waits for the running save. */
export const CorrectionFormNoDeps = CorrectionFormDef.make({
  init: ($) => {
    const correction = $.props.correction;
    return {
      day: correction?.day ?? $.props.today,
      hours: correction === null ? "" : formatBalance(correction.minutes),
      note: correction?.note ?? "",
      status: { _tag: "Editing" as const, error: null },
    };
  },
  update: {
    UpdatedDay: ($, { value }) => $.evolve({ day: value }),
    UpdatedHours: ($, { value }) => $.evolve({ hours: value }),
    UpdatedNote: ($, { value }) => $.evolve({ note: value }),
    Submitted: ($) => {
      // A second submit while the first saves would save a second correction.
      if ($.model.status._tag === "Saving") return $.model;
      const { day, hours, note } = $.model;
      const result = correctionToSave({ day, hours, note });
      if (result._tag === "Invalid") return $.evolve({ status: { _tag: "Editing", error: result.message } });
      const id = $.props.correction?.id;
      return $.evolve({ status: { _tag: "Saving" } }).run(
        SaveCorrection.make({ ...(id === undefined ? {} : { id }), ...result.value }).pipe(
          Command.match({
            onSuccess: () => CorrectionFormMessage.SucceededSave(),
            onFailure: () => CorrectionFormMessage.FailedSave(),
          }),
        ),
      );
    },
    ClickedCancel: ($) => $.emit(CorrectionFormEvents.Done()),
    SucceededSave: ($) => $.emit(CorrectionFormEvents.Done()),
    FailedSave: ($) => $.evolve({ status: { _tag: "Editing", error: "The correction could not be saved." } }),
  },
  view: (h, model) =>
    h.form
      .class("flex flex-col gap-2")
      .on("submit", CorrectionFormMessage.Submitted())
      .children(
        h.div.class("flex flex-wrap items-center gap-2 text-[12px]").children(
          h.input
            .attrs({ type: "date", "aria-label": "Day of the correction", min: EARLIEST_DAY })
            .class(compactFieldClass())
            .value(model.day)
            .on("input", ({ value }) => CorrectionFormMessage.UpdatedDay({ value })),
          h.input
            .attrs({ "aria-label": "Hours", placeholder: "-20h" })
            .class(compactFieldClass("w-24"))
            .value(model.hours)
            .on("input", ({ value }) => CorrectionFormMessage.UpdatedHours({ value })),
          h.input
            .attrs({ "aria-label": "Reason", placeholder: "Paid out with the March salary" })
            .class(compactFieldClass("min-w-56 flex-1"))
            .value(model.note)
            .on("input", ({ value }) => CorrectionFormMessage.UpdatedNote({ value })),
          Button(h, { size: "sm", className: "h-7 text-[12px]" })
            .attr("type", "submit")
            .disabled(model.status._tag === "Saving")
            .children("Save"),
          Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
            .on("click", CorrectionFormMessage.ClickedCancel())
            .children("Cancel"),
        ),
        model.status._tag === "Editing" &&
          model.status.error !== null &&
          h.p.attr("role", "alert").class("text-[12px] text-destructive").children(model.status.error),
      ),
});

const CorrectionForm = CorrectionFormNoDeps.pipe(Component.provide(SaveCorrection.layer));

// ---------------------------------------------------------------------------
// The card.
// ---------------------------------------------------------------------------

const BalanceCardMessage = UiSchema.TaggedEnum({
  ClickedEditStart: {},
  FinishedStart: {},
  ClickedStop: {},
  ClickedConfirmStop: {},
  ClickedKeep: {},
  SucceededStop: {},
  ClickedEditCorrection: { id: Schema.String },
  ClickedDeleteCorrection: { id: Schema.String },
  ClickedAddCorrection: {},
  FinishedCorrection: {},
});
export type BalanceCardMessage = typeof BalanceCardMessage.Type;

const BalanceCardDef = Html.component({
  name: "BalanceCard",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    editingStart: Schema.Boolean,
    confirmStop: Schema.Boolean,
    /** The correction being edited by id, `"new"` for a new one. */
    editing: Schema.NullOr(Schema.String),
  }),
  message: BalanceCardMessage,
  queries: {
    balance: { query: GetBalance, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
  },
  restore: () => ({ editingStart: false, confirmStop: false, editing: null }),
});

const ghost = (className = "") => ({
  variant: "ghost" as const,
  size: "sm" as const,
  className: `h-7 px-2 text-[12px] ${className}`,
});

/**
 * The overtime balance in Settings: where it starts, and the corrections that
 * are not tracked time (payouts, a cap at year end, a correction by HR). Time
 * off is not entered here: it has its own card, or comes from Everhour.
 */
const BalanceCardNoDeps = BalanceCardDef.make({
  init: () => ({ editingStart: false, confirmStop: false, editing: null }),
  update: {
    ClickedEditStart: ($) => $.evolve({ editingStart: (editing) => !editing }),
    FinishedStart: ($) => $.evolve({ editingStart: false }),
    ClickedStop: ($) => $.evolve({ confirmStop: true }),
    ClickedConfirmStop: ($) =>
      $.run(
        RunCommand.make({ command: { _tag: "SetBalanceStart", start: null } }).pipe(
          Command.match({ onSuccess: () => BalanceCardMessage.SucceededStop(), onFailure: () => Component.noop }),
        ),
      ),
    ClickedKeep: ($) => $.evolve({ confirmStop: false }),
    SucceededStop: ($) => $.evolve({ confirmStop: false }),
    ClickedEditCorrection: ($, { id }) => $.evolve({ editing: id }),
    ClickedDeleteCorrection: ($, { id }) =>
      $.run(RunCommand.make({ command: { _tag: "DeleteBalanceCorrection", id } }).pipe(ignoreRefusal)),
    ClickedAddCorrection: ($) => $.evolve({ editing: "new" }),
    FinishedCorrection: ($) => $.evolve({ editing: null }),
  },
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.balance)) return h.text("");
    const data = h.queries.balance.value;
    const { today } = h.props;
    const versions = AsyncResult.getOrElse(h.queries.schedules, () => []);
    const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => []);
    const correctionForm = (correction: typeof BalanceCorrection.Type | null) =>
      CorrectionForm(h, {
        key: correction?.id ?? "new",
        props: { correction, today },
        onEmit: { Done: () => BalanceCardMessage.FinishedCorrection() },
      });

    return h.div.class("rounded-lg border bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-foreground").children("Balance"),
      h.p
        .class("mt-1 text-[12px] text-muted-foreground")
        .children(
          "What you worked against your work schedule, less time off, in hours over or short. It starts on a day and changes only through tracked time, time off and the corrections below. Review shows it in full.",
        ),
      h.div.class("mt-3 rounded-md border text-[12px]").children(
        h.div.class("flex items-center gap-3 px-3 py-2").children(
          h.span.class("w-24 shrink-0 font-medium text-foreground").children("Starts"),
          h.span
            .class("min-w-0 flex-1 text-muted-foreground")
            .children(data.start === null ? "Not started: nothing is counted." : describeStart(data.start)),
          Button(h, ghost())
            .on("click", BalanceCardMessage.ClickedEditStart())
            .children(data.start === null ? "Start" : "Edit"),
          data.start !== null &&
            Button(h, ghost("text-muted-foreground")).on("click", BalanceCardMessage.ClickedStop()).children("Stop counting"),
        ),
        model.confirmStop &&
          h.div
            .attr("role", "alert")
            .class("flex flex-wrap items-center gap-2 border-t px-3 py-2")
            .children(
              h.span.class("flex-1").children("The start goes; corrections and checked days stay for a new start."),
              Button(h, { variant: "destructive", size: "sm", className: "h-7 text-[12px]" })
                .on("click", BalanceCardMessage.ClickedConfirmStop())
                .children("Stop counting"),
              Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
                .on("click", BalanceCardMessage.ClickedKeep())
                .children("Keep it"),
            ),
        model.editingStart &&
          h.div.class("border-t p-3").children(
            BalanceStartForm(h, {
              props: { data, today, versions, timeOff, cancellable: true },
              onEmit: {
                Saved: () => BalanceCardMessage.FinishedStart(),
                Cancelled: () => BalanceCardMessage.FinishedStart(),
              },
            }),
          ),
      ),
      h.h4.class("mb-1.5 mt-4 text-[12px] font-semibold").children("Corrections"),
      data.corrections.length > 0 &&
        h.ul
          .attr("aria-label", "Corrections")
          .class("divide-y rounded-md border text-[12px]")
          .children(
            [...data.corrections].reverse().map((correction) =>
              h.li
                .key(correction.id)
                .class("px-3 py-1.5")
                .children(
                  model.editing === correction.id
                    ? correctionForm(correction)
                    : h.div.class("flex items-center gap-3").children(
                        h.span.class("w-36 shrink-0 tabular-nums").children(formatDate(correction.day)),
                        h.span
                          .class("min-w-0 flex-1")
                          .children(
                            correction.note,
                            data.start !== null &&
                              correction.day < data.start.firstDay &&
                              h.span.class("text-muted-foreground").children(" · before the start, not counted"),
                          ),
                        h.span.class("tabular-nums").children(formatBalance(correction.minutes)),
                        Button(h, ghost())
                          .on("click", BalanceCardMessage.ClickedEditCorrection({ id: correction.id }))
                          .children("Edit"),
                        Button(h, ghost("text-muted-foreground"))
                          .attr("aria-label", `Delete the correction ${correction.note}`)
                          .on("click", BalanceCardMessage.ClickedDeleteCorrection({ id: correction.id }))
                          .children("Delete"),
                      ),
                ),
            ),
          ),
      model.editing === "new"
        ? h.div.class("mt-2 rounded-md border px-3 py-2").children(correctionForm(null))
        : Button(h, { variant: "outline", size: "sm", className: "mt-2 h-8 text-[12px]" })
            .on("click", BalanceCardMessage.ClickedAddCorrection())
            .children("Add a correction"),
    );
  },
});

export const BalanceCard = BalanceCardNoDeps.pipe(
  Component.provide([GetBalance.layer, GetWorkSchedules.layer, GetTimeOff.layer, RunCommand.layer]),
);
