import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { isInterval, runningMs as runningMsOf, TimeEntry } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { formatClock, formatMs } from "@/lib/format";
import { pulledBy } from "@/lib/integrationNames";
import {
  deleteRefusalText,
  IDLE_EDITOR,
  pendingWrite,
  TimeEntryEditor,
  type TimeEntryEditorEvent,
  type TimeEntryEditorState,
  timeEntryEditorUpdate,
  type TimeEntryWrite,
} from "@/lib/timeEntryEditor";
import { elapsedSince } from "@/lib/tick";
import { GetNow } from "../app/clock";
import { AddTimeEntry, RunCommand } from "../io/tasks";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { ChevronDown, ChevronRight, Pencil, Plus, X } from "../ui/icons";
import { Input } from "../ui/Input";
import { DeleteEntryButton } from "./DeleteEntryButton";

const localZone = DateTime.zoneMakeLocal();

const Field = Schema.Literals(["start", "end"]);

export const TimeEntryListMessage = UiSchema.TaggedEnum({
  ClickedToggle: {},
  ClickedEditEntry: { entryId: Schema.String, start: Schema.String, end: Schema.String },
  ClickedEditRunning: { start: Schema.String },
  ClickedAddEntry: {},
  ChangedField: { field: Field, value: Schema.String },
  ClickedCancel: {},
  ClickedSave: {},
  ConfirmedDelete: { entryId: Schema.String },
  SucceededSave: { editorId: Schema.Number },
  FailedSave: { editorId: Schema.Number, reason: Schema.String },
  SucceededDelete: {},
  FailedDelete: { reason: Schema.String },
});
export type TimeEntryListMessage = typeof TimeEntryListMessage.Type;

const TimeEntryListDef = Html.component({
  name: "TimeEntryList",
  props: Schema.Struct({
    taskId: Schema.String,
    /** The day the entries belong to; new entries go on it. */
    day: Schema.String,
    entries: Schema.Array(TimeEntry),
    /** Start of the running segment when it is on this day. */
    runningSinceMs: Schema.NullOr(Schema.Number),
  }),
  model: Schema.Struct({
    expanded: Schema.Boolean,
    editor: TimeEntryEditor,
    /** How many editors were opened (`TimeEntryEditorState`). */
    opened: Schema.Number,
    /** Why the last delete was refused; the open editor keeps its own error. */
    deleteError: Schema.NullOr(Schema.String),
  }),
  message: TimeEntryListMessage,
  queries: {
    /** The time the running segment is shown at, while there is one. */
    now: {
      query: GetNow,
      args: ({ props }) => (props.runningSinceMs === null ? undefined : elapsedSince(props.runningSinceMs)),
    },
  },
  restore: (model) => ({ ...model, editor: IDLE_EDITOR.editor, deleteError: null }),
});

type Draw = Html.H<TimeEntryListMessage>;

/** Two time fields (start, and end unless `end` is null), Save or Add, and the cross that cancels. */
const EditorRow = (
  h: Draw,
  options: { readonly start: string; readonly end: string | null; readonly save: string; readonly canSave: boolean },
) => {
  const field = (name: "start" | "end", value: string) =>
    Input(h, { className: "h-6 w-16 px-1 text-xs" })
      .attrs({ "aria-label": name === "start" ? "Start" : "End", placeholder: "HH:mm" })
      .value(value)
      .on("input", ({ value }) => TimeEntryListMessage.ChangedField({ field: name, value }));
  return h.div.class("flex items-center gap-1.5 text-xs").children(
    field("start", options.start),
    options.end === null ? h.span.class("text-muted-foreground").children("- Running") : h.span("-"),
    options.end !== null && field("end", options.end),
    Button(h, { variant: "ghost", size: "sm", className: "h-6 px-1.5 text-xs" })
      .disabled(!options.canSave)
      .on("click", TimeEntryListMessage.ClickedSave())
      .children(options.save),
    Button(h, { variant: "ghost", size: "sm", className: "h-6 w-6 p-0" })
      .on("click", TimeEntryListMessage.ClickedCancel())
      .children(Icon(h, X, "h-3 w-3")),
  );
};

const timeEntryListView = TimeEntryListDef.view((h, model) => {
  const { taskId, day, entries, runningSinceMs } = h.props;
  const { editor } = model;
  const nowMs = AsyncResult.getOrElse(h.queries.now, () => null);
  const runningMs = nowMs === null ? 0 : runningMsOf(runningSinceMs, nowMs, localZone);
  const totalMs = entries.reduce((sum, entry) => sum + entry.durationMs, 0) + runningMs;
  const count = entries.length + (runningSinceMs === null ? 0 : 1);
  const canSave = pendingWrite(editor, taskId, day, localZone) !== null;
  const iconButton = { variant: "ghost", size: "sm" } as const;

  return h.div.children(
    h.button
      .attr("type", "button")
      .class("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent")
      .on("click", TimeEntryListMessage.ClickedToggle())
      .children(
        Icon(h, model.expanded ? ChevronDown : ChevronRight, "h-3.5 w-3.5 shrink-0"),
        h.span.class("font-medium").children(formatMs(totalMs)),
        h.span.class("text-muted-foreground").children(`(${count} ${count === 1 ? "entry" : "entries"})`),
      ),
    model.expanded &&
      h.div.class("mt-1 flex flex-col gap-1 pl-2").children(
        entries.map((entry) =>
          editor._tag === "Editing" && editor.entryId === entry.id
            ? EditorRow(h, { start: editor.start, end: editor.end, save: "Save", canSave }).key(entry.id)
            : h.div
                .key(entry.id)
                .class("flex items-center gap-1.5 text-xs")
                .children(
                  h.span
                    .class("text-muted-foreground")
                    .children(
                      isInterval(entry)
                        ? `${formatClock(entry.startedAtMs)} - ${formatClock(entry.endedAtMs)}`
                        : pulledBy(entry.id) === null
                          ? "Synced"
                          : `Added in ${pulledBy(entry.id)}`,
                    ),
                  h.span.class("font-medium").children(formatMs(entry.durationMs)),
                  isInterval(entry) &&
                    h.div.class("ml-auto flex items-center gap-0.5").children(
                      Button(h, { ...iconButton, className: "h-5 w-5 p-0" })
                        .attr("aria-label", "Edit entry")
                        .on(
                          "click",
                          TimeEntryListMessage.ClickedEditEntry({
                            entryId: entry.id,
                            start: formatClock(entry.startedAtMs),
                            end: formatClock(entry.endedAtMs),
                          }),
                        )
                        .children(Icon(h, Pencil, "h-3 w-3")),
                      DeleteEntryButton(h, {
                        key: entry.id,
                        props: {},
                        onEmit: { Confirmed: () => TimeEntryListMessage.ConfirmedDelete({ entryId: entry.id }) },
                      }),
                    ),
                ),
        ),
        // The running segment: only its start can change.
        runningSinceMs !== null &&
          (editor._tag === "EditingRunning"
            ? EditorRow(h, { start: editor.start, end: null, save: "Save", canSave })
            : h.div.class("flex items-center gap-1.5 text-xs").children(
                h.span.class("text-amber-600").children(`${formatClock(runningSinceMs)} - Running`),
                h.span.class("font-medium").children(formatMs(runningMs)),
                Button(h, { ...iconButton, className: "ml-auto h-5 w-5 p-0" })
                  .attr("aria-label", "Edit running start")
                  .on("click", TimeEntryListMessage.ClickedEditRunning({ start: formatClock(runningSinceMs) }))
                  .children(Icon(h, Pencil, "h-3 w-3")),
              )),
        model.deleteError !== null && h.p.attr("role", "alert").class("text-xs text-destructive").children(model.deleteError),
        editor._tag !== "Idle" &&
          editor.error !== null &&
          h.p.attr("role", "alert").class("text-xs text-destructive").children(editor.error),
        editor._tag === "Adding"
          ? EditorRow(h, { start: editor.start, end: editor.end, save: "Add", canSave })
          : Button(h, { ...iconButton, className: "h-6 justify-start gap-1 px-1 text-xs text-muted-foreground" })
              .on("click", TimeEntryListMessage.ClickedAddEntry())
              .children(Icon(h, Plus, "h-3 w-3"), "Add entry"),
      ),
  );
});

type Rejected = { readonly reason: { readonly _tag: string } };

/** What a save reports, for the editor that sent it: saved closes it, refused keeps it open with the reason. */
const savedBy = (editorId: number) =>
  Command.match({
    onSuccess: () => TimeEntryListMessage.SucceededSave({ editorId }),
    onFailure: (rejected: Rejected) => TimeEntryListMessage.FailedSave({ editorId, reason: rejected.reason._tag }),
  });

/** What a delete reports, apart from the open editor. */
const deleted = Command.match({
  onSuccess: () => TimeEntryListMessage.SucceededDelete(),
  onFailure: (rejected: Rejected) => TimeEntryListMessage.FailedDelete({ reason: rejected.reason._tag }),
});

const writeCommand = (write: TimeEntryWrite) =>
  write._tag === "Add"
    ? AddTimeEntry.make({ taskId: write.taskId, time: write.time }).pipe(savedBy(write.editorId))
    : RunCommand.make({ command: write.command }).pipe(savedBy(write.editorId));

/** The editor after `event`, through the pure `timeEntryEditorUpdate`. */
const send = (model: TimeEntryEditorState, event: TimeEntryEditorEvent): TimeEntryEditorState =>
  timeEntryEditorUpdate({ editor: model.editor, opened: model.opened }, event);

/**
 * A day's time on a task's page: the total and the number of entries, opening
 * the entries to edit or delete (asked first), the running segment whose start
 * can be corrected, and a new entry. A refused save keeps what was typed and
 * says why; Save waits while its write runs. A delete leaves the open editor
 * alone and says apart from it why it was refused. The editor is the pure
 * `lib/timeEntryEditor.ts`; Save sends its `pendingWrite`.
 */
export const TimeEntryListNoDeps = TimeEntryListDef.make({
  init: () => ({ expanded: false, ...IDLE_EDITOR, deleteError: null }),
  update: {
    ClickedToggle: ($) => $.evolve({ expanded: (expanded) => !expanded }),
    ClickedEditEntry: ($, { entryId, start, end }) => $.evolve(send($.model, { _tag: "EditEntry", entryId, start, end })),
    ClickedEditRunning: ($, { start }) => $.evolve(send($.model, { _tag: "EditRunning", start })),
    ClickedAddEntry: ($) => $.evolve(send($.model, { _tag: "Add" })),
    ChangedField: ($, { field, value }) => $.evolve(send($.model, { _tag: "Changed", field, value })),
    ClickedCancel: ($) => $.evolve(send($.model, { _tag: "Cancelled" })),
    ClickedSave: ($) => {
      const write = pendingWrite($.model.editor, $.props.taskId, $.props.day, localZone);
      return write === null ? $.model : $.evolve(send($.model, { _tag: "Saving" })).run(writeCommand(write));
    },
    ConfirmedDelete: ($, { entryId }) =>
      $.evolve({ deleteError: null }).run(RunCommand.make({ command: { _tag: "DeleteTimeEntry", entryId } }).pipe(deleted)),
    SucceededSave: ($, { editorId }) => $.evolve(send($.model, { _tag: "Saved", editorId })),
    FailedSave: ($, { editorId, reason }) => $.evolve(send($.model, { _tag: "Failed", editorId, reason })),
    SucceededDelete: ($) => $.evolve({ deleteError: null }),
    FailedDelete: ($, { reason }) => $.evolve({ deleteError: deleteRefusalText(reason) }),
  },
  view: timeEntryListView,
});

export const TimeEntryList = TimeEntryListNoDeps.pipe(Component.provide([AddTimeEntry.layer, RunCommand.layer, GetNow.layer]));
