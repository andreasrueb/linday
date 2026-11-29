import type { Command, IntervalTime } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { localTimeToMs } from "./time";
import { refusalText } from "./refusals";

/** What every open editor holds besides its times. */
const Open = {
  /** Tells this editor from the ones opened before, so a late result of theirs is ignored. */
  id: Schema.Number,
  /** Its write runs: Save waits for the result. */
  saving: Schema.Boolean,
  /** Why its last write was refused. */
  error: Schema.NullOr(Schema.String),
};

/**
 * The editor of a day's time entries on a task's page: at most one entry is
 * edited, or the running segment's start corrected, or one entry added, at a
 * time. A refusal and a running save belong to the open editor and go with it.
 * `timeEntryEditorUpdate` is pure; `pendingWrite` says what Save would send,
 * or null while a typed time is not valid or a save runs.
 */
export const TimeEntryEditor = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Editing", { entryId: Schema.String, start: Schema.String, end: Schema.String, ...Open }),
  Schema.TaggedStruct("EditingRunning", { start: Schema.String, ...Open }),
  Schema.TaggedStruct("Adding", { start: Schema.String, end: Schema.String, ...Open }),
]);
export type TimeEntryEditor = typeof TimeEntryEditor.Type;

export const TimeEntryEditorState = Schema.Struct({
  editor: TimeEntryEditor,
  /** How many editors were opened: the next one's id follows it. */
  opened: Schema.Number,
});
export type TimeEntryEditorState = typeof TimeEntryEditorState.Type;

export type TimeEntryEditorEvent =
  /** Opens an entry for editing, with its times as shown (HH:mm). */
  | { readonly _tag: "EditEntry"; readonly entryId: string; readonly start: string; readonly end: string }
  | { readonly _tag: "EditRunning"; readonly start: string }
  | { readonly _tag: "Add" }
  | { readonly _tag: "Changed"; readonly field: "start" | "end"; readonly value: string }
  | { readonly _tag: "Cancelled" }
  /** Save sent the open editor's write. */
  | { readonly _tag: "Saving" }
  /** The write of editor `editorId` went through. */
  | { readonly _tag: "Saved"; readonly editorId: number }
  /** The write of editor `editorId` was refused, with the rejection's tag if it had one. */
  | { readonly _tag: "Failed"; readonly editorId: number; readonly reason: string | undefined };

/** What Save sends for editor `editorId`: a command, or a new entry (whose id the write function makes). */
export type TimeEntryWrite =
  | { readonly _tag: "Command"; readonly editorId: number; readonly command: Command }
  | { readonly _tag: "Add"; readonly editorId: number; readonly taskId: string; readonly time: typeof IntervalTime.Type };

export const IDLE_EDITOR: TimeEntryEditorState = { editor: { _tag: "Idle" }, opened: 0 };

/** What a refusal says here, where the entry's times are in view. */
const ENTRY_REFUSALS = {
  InvalidInterval: "The end must be after the start and not in the future.",
  CrossesMidnight: "An entry stays within one day; add a second one for the rest.",
  ClockMovedBackwards: "The start cannot be before time already recorded.",
  OwnedByIntegration: "This time is managed by an integration.",
};

/**
 * What a refusal says in the running segment's start editor. A timer that
 * ran past midnight before the app saw the new day was stopped there, while
 * the row may still say it runs.
 */
const RUNNING_REFUSALS = { ...ENTRY_REFUSALS, NotRunning: "The timer has stopped, maybe at midnight." };

/** What a refused delete says, shown apart from the open editor. */
export const deleteRefusalText = (reason: string | undefined): string =>
  refusalText(reason, "This entry could not be deleted.");

const changed = (editor: TimeEntryEditor, field: "start" | "end", value: string): TimeEntryEditor => {
  switch (editor._tag) {
    case "Idle":
      return editor;
    case "EditingRunning":
      return field === "start" ? { ...editor, start: value } : editor;
    case "Editing":
    case "Adding":
      return { ...editor, [field]: value };
  }
};

type Fresh = { readonly id: number; readonly saving: false; readonly error: null };

/** A new editor, with no error and nothing saving. */
const open = (state: TimeEntryEditorState, editor: (fresh: Fresh) => TimeEntryEditor): TimeEntryEditorState => {
  const opened = state.opened + 1;
  return { opened, editor: editor({ id: opened, saving: false, error: null }) };
};

export const timeEntryEditorUpdate = (state: TimeEntryEditorState, event: TimeEntryEditorEvent): TimeEntryEditorState => {
  const { editor } = state;
  switch (event._tag) {
    case "EditEntry":
      return open(state, (o) => ({ _tag: "Editing", entryId: event.entryId, start: event.start, end: event.end, ...o }));
    case "EditRunning":
      return open(state, (o) => ({ _tag: "EditingRunning", start: event.start, ...o }));
    case "Add":
      return open(state, (o) => ({ _tag: "Adding", start: "", end: "", ...o }));
    case "Changed":
      return { ...state, editor: changed(editor, event.field, event.value) };
    case "Cancelled":
      return { ...state, editor: { _tag: "Idle" } };
    case "Saving":
      return editor._tag === "Idle" ? state : { ...state, editor: { ...editor, saving: true, error: null } };
    case "Saved":
      // A result for an editor no longer open is ignored: what is open now stays as it is.
      return editor._tag !== "Idle" && editor.id === event.editorId ? { ...state, editor: { _tag: "Idle" } } : state;
    case "Failed":
      // The editor stays open with what was typed, so it can be corrected.
      return editor._tag !== "Idle" && editor.id === event.editorId
        ? {
            ...state,
            editor: {
              ...editor,
              saving: false,
              error: refusalText(
                event.reason,
                "This could not be saved.",
                editor._tag === "EditingRunning" ? RUNNING_REFUSALS : ENTRY_REFUSALS,
              ),
            },
          }
        : state;
  }
};

/** Start and end on `day`, or null while either is not a valid time. */
const interval = (day: string, start: string, end: string, zone: DateTime.TimeZone) => {
  const startedAtMs = localTimeToMs(day, start, zone);
  const endedAtMs = localTimeToMs(day, end, zone);
  return startedAtMs !== null && endedAtMs !== null ? { _tag: "Interval" as const, startedAtMs, endedAtMs } : null;
};

/** What Save would send for the open editor, on `day` in `zone`; null when idle, saving or a time is not valid. */
export const pendingWrite = (
  editor: TimeEntryEditor,
  taskId: string,
  day: string,
  zone: DateTime.TimeZone,
): TimeEntryWrite | null => {
  if (editor._tag === "Idle" || editor.saving) return null;
  const editorId = editor.id;
  switch (editor._tag) {
    case "Editing": {
      const time = interval(day, editor.start, editor.end, zone);
      return time === null
        ? null
        : { _tag: "Command", editorId, command: { _tag: "EditTimeEntry", entryId: editor.entryId, time } };
    }
    case "EditingRunning": {
      const atMs = localTimeToMs(day, editor.start, zone);
      return atMs === null ? null : { _tag: "Command", editorId, command: { _tag: "CorrectRunningStart", taskId, atMs } };
    }
    case "Adding": {
      const time = interval(day, editor.start, editor.end, zone);
      return time === null ? null : { _tag: "Add", editorId, taskId, time };
    }
  }
};
