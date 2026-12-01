import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { TimeOff, TimeOffPortion } from "@linday/shared";
import * as Schema from "effect/Schema";
import { EARLIEST_DAY } from "@/lib/balance";
import { newTimeOffDraft, TimeOffDraft, timeOffDraftOf, timeOffToSave } from "@/lib/timeOffForm";
import { SaveTimeOff } from "../io/schedule";
import { Button } from "../ui/Button";
import { compactFieldClass } from "../ui/Input";
import { Segmented } from "../ui/Segmented";

export const TimeOffFormMessage = UiSchema.TaggedEnum({
  UpdatedFirstDay: { value: Schema.String },
  UpdatedLastDay: { value: Schema.String },
  ChosePortion: { portion: TimeOffPortion },
  UpdatedHours: { value: Schema.String },
  UpdatedKind: { value: Schema.String },
  Submitted: {},
  ClickedCancel: {},
  SucceededSave: {},
  FailedSave: {},
});
export type TimeOffFormMessage = typeof TimeOffFormMessage.Type;

/** `Done`: saved, or Cancel. */
export const TimeOffFormEvents = UiSchema.TaggedEnum({ Done: {} });

/** Open with why the last save was refused, or saving: a new entry gets a new id on each save. */
const TimeOffFormStatus = Schema.Union([
  Schema.TaggedStruct("Editing", { error: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Saving", {}),
]);

const TimeOffFormDef = Html.component({
  name: "TimeOffForm",
  /** `entry` to change, or `null` for a new one on `day`. */
  props: Schema.Struct({ entry: Schema.NullOr(TimeOff), day: Schema.String }),
  model: Schema.Struct({ draft: TimeOffDraft, status: TimeOffFormStatus }),
  message: TimeOffFormMessage,
  events: TimeOffFormEvents,
});

const PORTIONS = [
  ["full", "Full day"],
  ["half", "Half day"],
  ["hours", "Hours"],
] as const;

/**
 * Time off the user enters: first and last day (the last defaults to the
 * first), all of each day, half of it or some hours, and an optional name.
 * Save waits for the running save.
 */
export const TimeOffFormNoDeps = TimeOffFormDef.make({
  init: ($) => ({
    draft: $.props.entry === null ? newTimeOffDraft($.props.day) : timeOffDraftOf($.props.entry),
    status: { _tag: "Editing" as const, error: null },
  }),
  update: {
    UpdatedFirstDay: ($, { value }) =>
      // The last day follows the first while they were the same, so a single day needs one field.
      $.evolve({
        draft: (draft) => ({ ...draft, firstDay: value, lastDay: draft.lastDay === draft.firstDay ? value : draft.lastDay }),
      }),
    UpdatedLastDay: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, lastDay: value }) }),
    ChosePortion: ($, { portion }) => $.evolve({ draft: (draft) => ({ ...draft, portion }) }),
    UpdatedHours: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, hours: value }) }),
    UpdatedKind: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, kind: value }) }),
    Submitted: ($) => {
      // A second submit while the first saves would save a second entry.
      if ($.model.status._tag === "Saving") return $.model;
      const result = timeOffToSave($.model.draft);
      if (result._tag === "Invalid") return $.evolve({ status: { _tag: "Editing", error: result.message } });
      const id = $.props.entry?.sourceId;
      return $.evolve({ status: { _tag: "Saving" } }).run(
        SaveTimeOff.make({ ...(id === undefined ? {} : { id }), ...result.value }).pipe(
          Command.match({
            onSuccess: () => TimeOffFormMessage.SucceededSave(),
            onFailure: () => TimeOffFormMessage.FailedSave(),
          }),
        ),
      );
    },
    ClickedCancel: ($) => $.emit(TimeOffFormEvents.Done()),
    SucceededSave: ($) => $.emit(TimeOffFormEvents.Done()),
    FailedSave: ($) => $.evolve({ status: { _tag: "Editing", error: "The time off could not be saved." } }),
  },
  view: (h, { draft, status }) =>
    h.form
      .attr("aria-label", "Time off")
      .class("flex flex-col gap-2")
      .on("submit", TimeOffFormMessage.Submitted())
      .children(
        h.div.class("flex flex-wrap items-center gap-2 text-[12px]").children(
          h.input
            .attrs({ type: "date", "aria-label": "First day", min: EARLIEST_DAY })
            .class(compactFieldClass())
            .value(draft.firstDay)
            .on("input", ({ value }) => TimeOffFormMessage.UpdatedFirstDay({ value })),
          h.span.class("text-muted-foreground").children("to"),
          h.input
            .attrs({ type: "date", "aria-label": "Last day", min: EARLIEST_DAY })
            .class(compactFieldClass())
            .value(draft.lastDay)
            .on("input", ({ value }) => TimeOffFormMessage.UpdatedLastDay({ value })),
          Segmented(h, {
            label: "How much of each day",
            value: draft.portion,
            options: PORTIONS,
            onChange: (portion) => TimeOffFormMessage.ChosePortion({ portion }),
          }),
          draft.portion === "hours" &&
            h.input
              .attrs({ "aria-label": "Hours off each day", placeholder: "2h 30m" })
              .class(compactFieldClass("w-24"))
              .value(draft.hours)
              .on("input", ({ value }) => TimeOffFormMessage.UpdatedHours({ value })),
        ),
        h.div.class("flex flex-wrap items-center gap-2 text-[12px]").children(
          h.input
            .attrs({ "aria-label": "Name", placeholder: "Vacation, Public holiday, Sick day (optional)" })
            .class(compactFieldClass("min-w-56 flex-1"))
            .value(draft.kind)
            .on("input", ({ value }) => TimeOffFormMessage.UpdatedKind({ value })),
          Button(h, { size: "sm", className: "h-7 text-[12px]" })
            .attr("type", "submit")
            .disabled(status._tag === "Saving")
            .children("Save"),
          Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
            .on("click", TimeOffFormMessage.ClickedCancel())
            .children("Cancel"),
        ),
        status._tag === "Editing" &&
          status.error !== null &&
          h.p.attr("role", "alert").class("text-[12px] text-destructive").children(status.error),
      ),
});

export const TimeOffForm = TimeOffFormNoDeps.pipe(Component.provide(SaveTimeOff.layer));
