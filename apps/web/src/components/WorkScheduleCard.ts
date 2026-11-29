import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as View from "@effect/ui/View";
import * as Html from "@effect/ui/html/Html";
import { DEFAULT_WORK_SCHEDULE, scheduleOn, WEEKDAYS, type Weekday, type WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { formatDate } from "@/lib/format";
import {
  deleteEffect,
  describePastDays,
  describeSchedule,
  draftOf,
  type EditMode,
  editModeOf,
  nextMonday,
  saveCommands,
  type ScheduleDraft,
  ScheduleEditing,
  scheduleOf,
  WEEKDAY_LABELS,
  withFullTime,
  withPercent,
  withWeeklyHours,
} from "@/lib/schedule";
import { cn } from "@/lib/utils";
import { GetWorkSchedules } from "../io/schedule";
import { RunCommands } from "../io/tasks";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

const Day = Schema.Literals(WEEKDAYS);

export const WorkScheduleCardMessage = UiSchema.TaggedEnum({
  ClickedEdit: { effectiveFrom: Schema.String },
  ClickedChangeFromDay: {},
  ClickedDelete: { effectiveFrom: Schema.String },
  ClickedKeep: {},
  /** A field of the draft that is kept as typed. */
  UpdatedText: {
    field: Schema.Literals(["effectiveFrom", "startText", "breakText", "breakStartText"]),
    value: Schema.String,
  },
  UpdatedWeeklyHours: { value: Schema.String },
  UpdatedPercent: { value: Schema.String },
  UpdatedFullTime: { value: Schema.String },
  ClickedDay: { weekday: Day },
  UpdatedDayHours: { weekday: Day, value: Schema.String },
  ToggledCustom: { checked: Schema.Boolean },
  ToggledCorrectPast: { checked: Schema.Boolean },
  Submitted: {},
  ClickedCancel: {},
  SucceededSave: {},
  FailedSave: {},
  SucceededDelete: {},
  FailedDelete: {},
});
export type WorkScheduleCardMessage = typeof WorkScheduleCardMessage.Type;

/** The form: closed, open with why its last save was refused, or saving what it holds. */
const ScheduleForm = Schema.Union([
  Schema.TaggedStruct("Closed", {}),
  Schema.TaggedStruct("Editing", { editing: ScheduleEditing, error: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Saving", { editing: ScheduleEditing }),
]);
type ScheduleForm = typeof ScheduleForm.Type;

const CLOSED: ScheduleForm = { _tag: "Closed" };

/**
 * Deleting a version, by its start day, apart from the form: waiting for a
 * yes, running, or refused (shown at the version).
 */
const VersionDeletion = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Confirming", { effectiveFrom: Schema.String }),
  Schema.TaggedStruct("Deleting", { effectiveFrom: Schema.String }),
  Schema.TaggedStruct("Failed", { effectiveFrom: Schema.String, error: Schema.String }),
]);

const WorkScheduleCardDef = Html.component({
  name: "WorkScheduleCard",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({ form: ScheduleForm, deletion: VersionDeletion }),
  message: WorkScheduleCardMessage,
  queries: { schedules: { query: GetWorkSchedules, args: () => ({}) } },
  restore: () => ({ form: CLOSED, deletion: { _tag: "Idle" as const } }),
});

const SMALL = "h-7 px-2 text-[12px]";
const FIELD = "h-8 bg-background text-[12px]";

/** The saved versions; while nothing is saved the default applies, shown as the version from the start. */
const versionsOf = (saved: ReadonlyArray<WorkSchedule>): ReadonlyArray<WorkSchedule> =>
  saved.length === 0 ? [DEFAULT_WORK_SCHEDULE] : saved;

const modeOf = (editing: ScheduleEditing | null, saved: ReadonlyArray<WorkSchedule>, today: string): EditMode =>
  editing === null || editing.original === null ? { _tag: "Plain" } : editModeOf(saved, editing.original, today);

/** What the form holds, open or saving. */
const editingOf = (form: ScheduleForm): ScheduleEditing | null => (form._tag === "Closed" ? null : form.editing);

/** A field of the form: its name above it, the label holding both. */
const field = <M>(h: Html.H<M>, name: string, control: View.Content<M, never>) =>
  h.label.class("flex flex-col gap-1").children(h.span.class("font-medium text-foreground").children(name), control);

const scheduleForm = (
  h: Html.H<WorkScheduleCardMessage>,
  editing: ScheduleEditing,
  mode: EditMode,
  today: string,
  error: string | null,
  saving: boolean,
) => {
  const { draft, fromStart } = editing;
  const result = scheduleOf(draft);
  // The version in force changes from today on, unless the days that are over are corrected too.
  const fromToday = mode._tag === "FromToday" && !editing.correctPast;
  const pastNote =
    mode._tag === "FromToday"
      ? editing.correctPast
        ? ` This also changes past days: ${describePastDays(mode.past)}.`
        : " The change starts today; earlier days keep their target."
      : mode._tag === "PastOnly"
        ? ` This version covers only past days: saving changes ${describePastDays(mode.past)}.`
        : editing.original === null && draft.effectiveFrom < today
          ? " This also changes the past days from then on."
          : "";

  return h.form
    .attr("aria-label", "Work schedule")
    .class("mt-3 flex flex-col gap-3 rounded-md border bg-muted/30 p-3 text-[12px]")
    .on("submit", WorkScheduleCardMessage.Submitted())
    .children(
      h.div.class("flex flex-wrap items-end gap-3").children(
        field(
          h,
          "Starts on",
          fromToday
            ? h.span.class("flex h-8 items-center text-muted-foreground").children("Today")
            : fromStart
              ? h.span.class("flex h-8 items-center text-muted-foreground").children("The start")
              : Input(h, { className: cn(FIELD, "w-40") })
                  .attr("type", "date")
                  .value(draft.effectiveFrom)
                  .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedText({ field: "effectiveFrom", value })),
        ),
        !draft.custom &&
          field(
            h,
            "Hours a week",
            Input(h, { className: cn(FIELD, "w-24") })
              .attr("placeholder", "42")
              .value(draft.weeklyHours)
              .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedWeeklyHours({ value })),
          ),
        !draft.custom &&
          field(
            h,
            "Workload %",
            Input(h, { className: cn(FIELD, "w-16") })
              .attrs({ inputmode: "decimal", placeholder: "80" })
              .value(draft.percentText)
              .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedPercent({ value })),
          ),
        !draft.custom &&
          draft.percentText.trim() !== "" &&
          field(
            h,
            "Of a full-time week",
            Input(h, { className: cn(FIELD, "w-24") })
              .attr("placeholder", "42")
              .value(draft.fullTimeText)
              .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedFullTime({ value })),
          ),
        field(
          h,
          "Usual start",
          Input(h, { className: cn(FIELD, "w-28") })
            .attr("type", "time")
            .value(draft.startText)
            .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedText({ field: "startText", value })),
        ),
        field(
          h,
          "Usual break a day",
          Input(h, { className: cn(FIELD, "w-24") })
            .attr("placeholder", "45m")
            .value(draft.breakText)
            .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedText({ field: "breakText", value })),
        ),
        field(
          h,
          "Break starts at",
          Input(h, { className: cn(FIELD, "w-28") })
            .attr("type", "time")
            .value(draft.breakStartText)
            .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedText({ field: "breakStartText", value })),
        ),
      ),
      h.fieldset.class("flex flex-col gap-1.5").children(
        h.legend.class("mb-1.5 font-medium text-foreground").children("Working days"),
        h.div.class("flex flex-wrap gap-1.5").children(
          WEEKDAYS.map((weekday) => {
            const on = draft.workdays.includes(weekday);
            return h.div
              .key(weekday)
              .class("flex w-14 flex-col gap-1")
              .children(
                h.button
                  .attrs({ type: "button", "aria-pressed": on ? "true" : "false" })
                  .class(
                    cn(
                      "h-8 rounded-md border text-[12px] font-medium",
                      on ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground",
                    ),
                  )
                  .on("click", WorkScheduleCardMessage.ClickedDay({ weekday }))
                  .children(WEEKDAY_LABELS[weekday]),
                draft.custom &&
                  on &&
                  Input(h, { className: "h-8 bg-background px-1.5 text-center text-[12px]" })
                    .attr("aria-label", `Hours on ${WEEKDAY_LABELS[weekday]}`)
                    .value(draft.dayHours[weekday])
                    .on("input", ({ value }) => WorkScheduleCardMessage.UpdatedDayHours({ weekday, value })),
              );
          }),
        ),
      ),
      h.label.class("flex items-center gap-2 text-foreground").children(
        h.input
          .attr("type", "checkbox")
          .checked(draft.custom)
          .on("change", ({ checked }) => WorkScheduleCardMessage.ToggledCustom({ checked })),
        "Different hours on some days",
      ),
      h.p
        .attr("aria-live", "polite")
        .class("text-muted-foreground")
        .children(
          result._tag === "Valid" ? `${describeSchedule(result.schedule)}.` : result.message,
          result._tag === "Valid" && pastNote,
        ),
      mode._tag === "FromToday" &&
        h.label.class("flex items-center gap-2 text-foreground").children(
          h.input
            .attr("type", "checkbox")
            .checked(editing.correctPast)
            .on("change", ({ checked }) => WorkScheduleCardMessage.ToggledCorrectPast({ checked })),
          "Correct past days too",
        ),
      h.div.class("flex items-center gap-2").children(
        Button(h, { size: "sm", className: "h-8 text-[12px]" })
          .attr("type", "submit")
          .disabled(saving)
          .children(
            mode._tag === "PastOnly" || (mode._tag === "FromToday" && editing.correctPast)
              ? "Correct past days"
              : "Save schedule",
          ),
        Button(h, { variant: "ghost", size: "sm", className: "h-8 text-[12px]" })
          .on("click", WorkScheduleCardMessage.ClickedCancel())
          .children("Cancel"),
        error !== null && h.span.attr("role", "alert").class("text-destructive").children(error),
      ),
    );
};

/** Asks before a version is deleted whose days are partly over, and says what they would follow instead. */
const deleteConfirm = (
  h: Html.H<WorkScheduleCardMessage>,
  saved: ReadonlyArray<WorkSchedule>,
  version: WorkSchedule,
  today: string,
  deleting: boolean,
) => {
  const { replacement, past } = deleteEffect(saved, version, today);
  if (past === null) return h.text("");
  return h.div
    .attrs({ role: "alertdialog", "aria-label": "Delete this version?" })
    .class("mt-2 flex flex-wrap items-center gap-2")
    .children(
      h.p
        .class("min-w-0 flex-1 text-foreground")
        .children(
          `Deleting this changes past days: ${describePastDays(past)} would follow ${describeSchedule(replacement)}.`,
        ),
      Button(h, { variant: "destructive", size: "sm", className: SMALL })
        .disabled(deleting)
        .on("click", WorkScheduleCardMessage.ClickedDelete({ effectiveFrom: version.effectiveFrom }))
        .children("Delete version"),
      Button(h, { variant: "ghost", size: "sm", className: SMALL })
        .on("click", WorkScheduleCardMessage.ClickedKeep())
        .children("Keep"),
    );
};

/** The form with what it holds changed by `change`; nothing while it is closed. */
const withEditing = (form: ScheduleForm, change: (editing: ScheduleEditing) => ScheduleEditing): ScheduleForm =>
  form._tag === "Closed" ? form : { ...form, editing: change(form.editing) };

/** The form's draft changed by `change`; nothing while the form is closed. */
const withDraft = (form: ScheduleForm, change: (draft: ScheduleDraft) => ScheduleDraft): ScheduleForm =>
  withEditing(form, (editing) => ({ ...editing, draft: change(editing.draft) }));

/** A form opened on `editing`. */
const opened = (editing: ScheduleEditing): ScheduleForm => ({ _tag: "Editing", editing, error: null });

/**
 * The hours worked on each weekday and the usual break. A change is a new
 * version that starts on a day, so the targets of earlier days stay as they
 * were; changing or deleting what covers days that are over has to be asked
 * for. Deleting a version leaves the form open with its draft, unless it was
 * that version's; a save or delete waits for its result before another.
 */
export const WorkScheduleCardNoDeps = WorkScheduleCardDef.make({
  init: () => ({ form: CLOSED, deletion: { _tag: "Idle" as const } }),
  update: {
    ClickedEdit: ($, { effectiveFrom }) => {
      const saved = AsyncResult.getOrElse($.queries.schedules, () => []);
      const versions = versionsOf(saved);
      const index = versions.findIndex((version) => version.effectiveFrom === effectiveFrom);
      const version = versions[index];
      if (version === undefined) return $.model;
      return $.evolve({
        form: opened({ original: version, fromStart: index === 0, draft: draftOf(version), correctPast: false }),
      });
    },
    ClickedChangeFromDay: ($) => {
      const saved = AsyncResult.getOrElse($.queries.schedules, () => []);
      const current = scheduleOn(versionsOf(saved), $.props.today);
      return $.evolve({
        form: opened({
          original: null,
          fromStart: false,
          draft: { ...draftOf(current), effectiveFrom: nextMonday($.props.today) },
          correctPast: false,
        }),
      });
    },
    ClickedDelete: ($, { effectiveFrom }) => {
      const { deletion } = $.model;
      if (deletion._tag === "Deleting") return $.model;
      const saved = AsyncResult.getOrElse($.queries.schedules, () => []);
      const version = saved.find((other) => other.effectiveFrom === effectiveFrom);
      if (version === undefined) return $.model;
      // Days that are over would change: ask first.
      const confirmed = deletion._tag === "Confirming" && deletion.effectiveFrom === effectiveFrom;
      if (!confirmed && deleteEffect(saved, version, $.props.today).past !== null) {
        return $.evolve({ deletion: { _tag: "Confirming", effectiveFrom } });
      }
      return $.evolve({ deletion: { _tag: "Deleting", effectiveFrom } }).run(
        RunCommands.make({ commands: [{ _tag: "DeleteWorkSchedule", effectiveFrom }] }).pipe(
          Command.match({
            onSuccess: () => WorkScheduleCardMessage.SucceededDelete(),
            onFailure: () => WorkScheduleCardMessage.FailedDelete(),
          }),
        ),
      );
    },
    ClickedKeep: ($) => ($.model.deletion._tag === "Confirming" ? $.evolve({ deletion: { _tag: "Idle" } }) : $.model),
    UpdatedText: ($, { field, value }) =>
      $.evolve({ form: (form) => withDraft(form, (draft) => ({ ...draft, [field]: value })) }),
    UpdatedWeeklyHours: ($, { value }) =>
      $.evolve({ form: (form) => withDraft(form, (draft) => withWeeklyHours(draft, value)) }),
    UpdatedPercent: ($, { value }) => $.evolve({ form: (form) => withDraft(form, (draft) => withPercent(draft, value)) }),
    UpdatedFullTime: ($, { value }) =>
      $.evolve({ form: (form) => withDraft(form, (draft) => withFullTime(draft, value)) }),
    ClickedDay: ($, { weekday }) =>
      $.evolve({
        form: (form) =>
          withDraft(form, (draft) => ({
            ...draft,
            workdays: draft.workdays.includes(weekday)
              ? draft.workdays.filter((day) => day !== weekday)
              : WEEKDAYS.filter((day: Weekday) => day === weekday || draft.workdays.includes(day)),
          })),
      }),
    UpdatedDayHours: ($, { weekday, value }) =>
      $.evolve({
        form: (form) => withDraft(form, (draft) => ({ ...draft, dayHours: { ...draft.dayHours, [weekday]: value } })),
      }),
    ToggledCustom: ($, { checked }) =>
      $.evolve({
        form: (form) =>
          withDraft(form, (draft) => {
            // Start from the even split, so only the days that differ need typing.
            const even = scheduleOf({ ...draft, custom: false });
            const dayHours = checked && even._tag === "Valid" ? draftOf(even.schedule).dayHours : draft.dayHours;
            return { ...draft, custom: checked, dayHours };
          }),
      }),
    ToggledCorrectPast: ($, { checked }) =>
      $.evolve({ form: (form) => withEditing(form, (editing) => ({ ...editing, correctPast: checked })) }),
    Submitted: ($) => {
      const { form } = $.model;
      // A second submit while the first saves would send the same plan again.
      if (form._tag !== "Editing") return $.model;
      const { editing } = form;
      const saved = AsyncResult.getOrElse($.queries.schedules, () => []);
      const result = scheduleOf(editing.draft);
      if (result._tag === "Invalid") return $.evolve({ form: { ...form, error: result.message } });
      const plan = saveCommands({
        saved,
        original: editing.original,
        schedule: result.schedule,
        today: $.props.today,
        correctPast: editing.correctPast,
      });
      if (plan._tag === "Invalid") return $.evolve({ form: { ...form, error: plan.message } });
      if (plan.commands.length === 0) return $.evolve({ form: CLOSED });
      return $.evolve({ form: { _tag: "Saving", editing } }).run(
        RunCommands.make({ commands: plan.commands }).pipe(
          Command.match({
            onSuccess: () => WorkScheduleCardMessage.SucceededSave(),
            onFailure: () => WorkScheduleCardMessage.FailedSave(),
          }),
        ),
      );
    },
    ClickedCancel: ($) => $.evolve({ form: CLOSED }),
    // A result is for the form that saves; one cancelled or opened anew since stays as it is.
    SucceededSave: ($) => ($.model.form._tag === "Saving" ? $.evolve({ form: CLOSED }) : $.model),
    FailedSave: ($) => {
      const { form } = $.model;
      return form._tag === "Saving"
        ? $.evolve({ form: { _tag: "Editing", editing: form.editing, error: "The schedule could not be saved." } })
        : $.model;
    },
    SucceededDelete: ($) => {
      const { form, deletion } = $.model;
      if (deletion._tag !== "Deleting") return $.model;
      // A form on the deleted version has nothing left to change; any other keeps its draft.
      const onDeleted = editingOf(form)?.original?.effectiveFrom === deletion.effectiveFrom;
      return $.evolve({ form: onDeleted ? CLOSED : form, deletion: { _tag: "Idle" } });
    },
    FailedDelete: ($) => {
      const { deletion } = $.model;
      return deletion._tag === "Deleting"
        ? $.evolve({
            deletion: { _tag: "Failed", effectiveFrom: deletion.effectiveFrom, error: "The version could not be deleted." },
          })
        : $.model;
    },
  },
  view: (h, { form, deletion }) => {
    const saved = AsyncResult.getOrElse(h.queries.schedules, () => []);
    const { today } = h.props;
    const versions = versionsOf(saved);
    const current = scheduleOn(versions, today);
    const editing = editingOf(form);
    const mode = modeOf(editing, saved, today);
    const deletionOf = (version: WorkSchedule) =>
      deletion._tag !== "Idle" && deletion.effectiveFrom === version.effectiveFrom ? deletion : null;

    return h.div.class("rounded-lg border bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-foreground").children("Work schedule"),
      h.p
        .class("mt-1 text-[12px] text-muted-foreground")
        .children(
          "How many hours you work on which days. The day's target, the week view and “1d” in estimates follow it. The usual start and break place the day on the clock for the forecast and the review chart; they never change what is tracked. A change starts on a day you pick, so earlier days keep their target.",
        ),
      h.ul
        .attr("aria-label", "Schedule versions")
        .class("mt-3 divide-y rounded-md border text-[12px]")
        .children(
          versions.map((version, index) => {
            const ofVersion = deletionOf(version);
            return h.li
              .key(version.effectiveFrom)
              .class("px-3 py-2")
              .children(
                h.div.class("flex items-center gap-3").children(
                  h.span
                    .class("w-40 shrink-0 font-medium text-foreground")
                    .children(index === 0 ? "From the start" : `From ${formatDate(version.effectiveFrom)}`),
                  h.span.class("min-w-0 flex-1 text-muted-foreground").children(describeSchedule(version)),
                  version === current &&
                    versions.length > 1 &&
                    h.span
                      .class("rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary")
                      .children("Now"),
                  Button(h, { variant: "ghost", size: "sm", className: SMALL })
                    .on("click", WorkScheduleCardMessage.ClickedEdit({ effectiveFrom: version.effectiveFrom }))
                    .children("Edit"),
                  saved.length > 1 &&
                    Button(h, { variant: "ghost", size: "sm", className: cn(SMALL, "text-muted-foreground") })
                      .disabled(deletion._tag === "Deleting")
                      .attr(
                        "aria-label",
                        `Delete the version ${index === 0 ? "from the start" : `from ${version.effectiveFrom}`}`,
                      )
                      .on("click", WorkScheduleCardMessage.ClickedDelete({ effectiveFrom: version.effectiveFrom }))
                      .children("Delete"),
                ),
                (ofVersion?._tag === "Confirming" || ofVersion?._tag === "Deleting") &&
                  deleteConfirm(h, saved, version, today, ofVersion._tag === "Deleting"),
                ofVersion?._tag === "Failed" &&
                  h.p.attr("role", "alert").class("mt-2 text-destructive").children(ofVersion.error),
              );
          }),
        ),
      editing === null
        ? Button(h, { variant: "outline", size: "sm", className: "mt-3 h-8 text-[12px]" })
            .on("click", WorkScheduleCardMessage.ClickedChangeFromDay())
            .children("Change from a day on")
        : scheduleForm(h, editing, mode, today, form._tag === "Editing" ? form.error : null, form._tag === "Saving"),
    );
  },
});

export const WorkScheduleCard = WorkScheduleCardNoDeps.pipe(
  Component.provide([GetWorkSchedules.layer, RunCommands.layer]),
);
