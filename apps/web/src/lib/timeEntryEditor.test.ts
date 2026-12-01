import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import {
  IDLE_EDITOR,
  pendingWrite,
  timeEntryEditorUpdate,
  type TimeEntryEditorEvent,
  type TimeEntryEditorState,
} from "./timeEntryEditor";

const zurich = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");
const DAY = "2026-11-24"; // Zurich is UTC+1 then
const at = (utc: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${DAY}T${utc}:00Z`));

const after = (events: ReadonlyArray<TimeEntryEditorEvent>, from: TimeEntryEditorState = IDLE_EDITOR) =>
  events.reduce(timeEntryEditorUpdate, from);
const write = (state: TimeEntryEditorState) => pendingWrite(state.editor, "t1", DAY, zurich);

test("Save sends what the open editor holds, as times on the entry's day in the local zone", () => {
  const editing = after([
    { _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:00" },
    { _tag: "Changed", field: "end", value: "10:45" },
  ]);
  expect(write(editing)).toEqual({
    _tag: "Command",
    editorId: 1,
    command: {
      _tag: "EditTimeEntry",
      entryId: "e1",
      time: { _tag: "Interval", startedAtMs: at("08:00"), endedAtMs: at("09:45") },
    },
  });

  const running = after([
    { _tag: "EditRunning", start: "14:10" },
    { _tag: "Changed", field: "start", value: "13:55" },
  ]);
  expect(write(running)).toEqual({
    _tag: "Command",
    editorId: 1,
    command: { _tag: "CorrectRunningStart", taskId: "t1", atMs: at("12:55") },
  });

  const adding = after([
    { _tag: "Add" },
    { _tag: "Changed", field: "start", value: "7:30" },
    { _tag: "Changed", field: "end", value: "8:15" },
  ]);
  expect(write(adding)).toEqual({
    _tag: "Add",
    editorId: 1,
    taskId: "t1",
    time: { _tag: "Interval", startedAtMs: at("06:30"), endedAtMs: at("07:15") },
  });
});

test("Save is unavailable while a time is half typed, nothing is open, or its save runs", () => {
  expect(write(after([{ _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:" }]))).toBe(null);
  expect(write(after([{ _tag: "Add" }, { _tag: "Changed", field: "start", value: "7:30" }]))).toBe(null);
  expect(write(after([{ _tag: "EditRunning", start: "25:00" }]))).toBe(null);
  expect(write(after([{ _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:00" }, { _tag: "Cancelled" }]))).toBe(null);
  // A second Save would send the same entry again, and the overlap refusal would hide that the first went through.
  expect(write(after([{ _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:00" }, { _tag: "Saving" }]))).toBe(null);
});

const typed: ReadonlyArray<TimeEntryEditorEvent> = [
  { _tag: "Add" },
  { _tag: "Changed", field: "start", value: "7:30" },
  { _tag: "Changed", field: "end", value: "8:15" },
  { _tag: "Saving" },
];

test("a refused save keeps the editor and what was typed, with the reason or a general message", () => {
  expect(after([...typed, { _tag: "Failed", editorId: 1, reason: "TimeOverlap" }])).toEqual({
    editor: { _tag: "Adding", id: 1, start: "7:30", end: "8:15", saving: false, error: "This overlaps time already recorded." },
    opened: 1,
  });
  const error = (reason: string | undefined) => {
    const { editor } = after([...typed, { _tag: "Failed", editorId: 1, reason }]);
    return editor._tag === "Idle" ? null : editor.error;
  };
  // The editor's own text wins over the common one, which a reason without its own gets.
  expect(error("InvalidInterval")).toBe("The end must be after the start and not in the future.");
  expect(error("TaskIsDone")).toBe("This task is done. Reopen it first.");
  expect(error("SomethingNew")).toBe("This could not be saved.");
  expect(error(undefined)).toBe("This could not be saved.");
});

test("a refused start correction says the timer has stopped, maybe at midnight; elsewhere a stopped timer reads as usual", () => {
  const error = (events: ReadonlyArray<TimeEntryEditorEvent>) => {
    const { editor } = after([...events, { _tag: "Saving" }, { _tag: "Failed", editorId: 1, reason: "NotRunning" }]);
    return editor._tag === "Idle" ? null : editor.error;
  };
  expect([
    error([{ _tag: "EditRunning", start: "23:10" }]),
    error([{ _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:00" }]),
  ]).toEqual(["The timer has stopped, maybe at midnight.", "This task's timer is not running."]);
});

test("a refusal belongs to its editor: a save that goes through, Cancel, or opening another editor clears it", () => {
  const refused = after([
    { _tag: "EditRunning", start: "14:10" },
    { _tag: "Saving" },
    { _tag: "Failed", editorId: 1, reason: "ClockMovedBackwards" },
  ]);
  expect(after([{ _tag: "Saving" }, { _tag: "Saved", editorId: 1 }], refused)).toEqual({ editor: { _tag: "Idle" }, opened: 1 });
  expect(after([{ _tag: "Add" }], refused)).toEqual({
    editor: { _tag: "Adding", id: 2, start: "", end: "", saving: false, error: null },
    opened: 2,
  });
  expect(after([{ _tag: "EditEntry", entryId: "e1", start: "9:00", end: "10:00" }], refused).editor).toEqual({
    _tag: "Editing",
    id: 2,
    entryId: "e1",
    start: "9:00",
    end: "10:00",
    saving: false,
    error: null,
  });
  expect(after([{ _tag: "Cancelled" }, { _tag: "EditRunning", start: "14:10" }], refused).editor).toEqual({
    _tag: "EditingRunning",
    id: 2,
    start: "14:10",
    saving: false,
    error: null,
  });
});

test("the result of a save sent from an editor no longer open leaves the open one as it is", () => {
  // Entry e1 is saving when e2 is opened, then a new entry is added and saved as well.
  const other = after([
    ...typed,
    { _tag: "EditEntry", entryId: "e2", start: "9:00", end: "10:00" },
    { _tag: "Changed", field: "end", value: "10:30" },
  ]);
  expect(timeEntryEditorUpdate(other, { _tag: "Saved", editorId: 1 })).toEqual(other);
  expect(timeEntryEditorUpdate(other, { _tag: "Failed", editorId: 1, reason: "TimeOverlap" })).toEqual(other);

  const addingAgain = after([{ _tag: "Cancelled" }, ...typed], other);
  expect(timeEntryEditorUpdate(addingAgain, { _tag: "Saved", editorId: 1 })).toEqual(addingAgain);
  expect(timeEntryEditorUpdate(addingAgain, { _tag: "Saved", editorId: 3 })).toEqual({ editor: { _tag: "Idle" }, opened: 3 });
});
