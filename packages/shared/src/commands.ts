import * as Schema from "effect/Schema";
import {
  BalanceCorrection,
  BalanceStart,
  Day,
  Millis,
  Minutes,
  TaskPresence,
  TimeOffEntry,
  TimeOffPortion,
  Title,
  WorkSchedule,
} from "./model";

/** Who issued a command: the user, or an integration applying remote changes. */
export const Origin = Schema.Union([
  Schema.TaggedStruct("User", {}),
  Schema.TaggedStruct("Integration", { integrationId: Schema.String }),
]);
export type Origin = typeof Origin.Type;

export const userOrigin: Origin = { _tag: "User" };

/** Where a row goes: right after `afterTaskId`, or first with `null`. */
export const Placement = Schema.Struct({ afterTaskId: Schema.NullOr(Schema.String) });
export type Placement = typeof Placement.Type;

export const CreateTask = Schema.TaggedStruct("CreateTask", {
  id: Schema.String,
  title: Title,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  estimateMinutes: Schema.optionalKey(Schema.NullOr(Minutes)),
  /** `booked` is for integrations only; a task is listed otherwise. */
  presence: Schema.optionalKey(TaskPresence),
});
/** Puts a task into the user's list or takes it out (integrations only: the list is theirs to say). */
export const SetPresence = Schema.TaggedStruct("SetPresence", { taskId: Schema.String, presence: TaskPresence });
export const UpdateTask = Schema.TaggedStruct("UpdateTask", {
  taskId: Schema.String,
  title: Schema.optionalKey(Title),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  estimateMinutes: Schema.optionalKey(Schema.NullOr(Minutes)),
});
export const DeleteTask = Schema.TaggedStruct("DeleteTask", { taskId: Schema.String });
export const ReorderTask = Schema.TaggedStruct("ReorderTask", {
  taskId: Schema.String,
  afterTaskId: Schema.NullOr(Schema.String),
});
export const SetLabels = Schema.TaggedStruct("SetLabels", {
  taskId: Schema.String,
  labelIds: Schema.Array(Schema.String),
});
export const CreateLabel = Schema.TaggedStruct("CreateLabel", {
  id: Schema.String,
  name: Title,
  color: Schema.String,
});
/**
 * Gives the task the label named `name`, in any case: the one that has that
 * name, or a new one with `labelId` and `color`. Retried with the same
 * `labelId`, it changes nothing.
 */
export const AddLabelByName = Schema.TaggedStruct("AddLabelByName", {
  taskId: Schema.String,
  labelId: Schema.String,
  name: Title,
  color: Schema.String,
});

export const Start = Schema.TaggedStruct("Start", { taskId: Schema.String });
export const Pause = Schema.TaggedStruct("Pause", { taskId: Schema.String, atMs: Schema.optionalKey(Millis) });
export const CorrectRunningStart = Schema.TaggedStruct("CorrectRunningStart", {
  taskId: Schema.String,
  atMs: Millis,
});
export const DiscardRunningSegment = Schema.TaggedStruct("DiscardRunningSegment", { taskId: Schema.String });
export const Finish = Schema.TaggedStruct("Finish", { taskId: Schema.String });
export const Reopen = Schema.TaggedStruct("Reopen", { taskId: Schema.String });

export const Plan = Schema.TaggedStruct("Plan", {
  taskId: Schema.String,
  day: Day,
  plannedMinutes: Schema.optionalKey(Schema.NullOr(Minutes)),
  placement: Schema.optionalKey(Placement),
});
export const Unplan = Schema.TaggedStruct("Unplan", { taskId: Schema.String, day: Day });
export const Reschedule = Schema.TaggedStruct("Reschedule", {
  taskId: Schema.String,
  from: Day,
  to: Day,
  placement: Schema.optionalKey(Placement),
});
export const Reorder = Schema.TaggedStruct("Reorder", { taskId: Schema.String, day: Day, placement: Placement });
/**
 * Takes a task off a day it is on only for time that is gone there: its
 * `worked` row without time, a running timer or a status change on that day
 * (integrations only: what an integration put on a day and took back). Any
 * other row, and a done task's done day, stay.
 */
export const ClearWorkedDay = Schema.TaggedStruct("ClearWorkedDay", { taskId: Schema.String, day: Day });

/** Tracked time with both ends. */
export const IntervalTime = Schema.TaggedStruct("Interval", { startedAtMs: Millis, endedAtMs: Millis });
/** Tracked time known only as a duration on a day (integrations only). */
export const DurationTime = Schema.TaggedStruct("Duration", {
  day: Day,
  durationMs: Schema.Int.check(Schema.isGreaterThan(0)),
});

export const AddTimeEntry = Schema.TaggedStruct("AddTimeEntry", {
  /** Caller-generated, so retrying a duration-only entry is a no-op. */
  id: Schema.String,
  taskId: Schema.String,
  time: Schema.Union([IntervalTime, DurationTime]),
});
export const EditTimeEntry = Schema.TaggedStruct("EditTimeEntry", {
  entryId: Schema.String,
  time: Schema.Union([IntervalTime, Schema.TaggedStruct("Duration", { durationMs: Schema.Int.check(Schema.isGreaterThan(0)) })]),
});
export const DeleteTimeEntry = Schema.TaggedStruct("DeleteTimeEntry", { entryId: Schema.String });

/** The later side of a timeline boundary: a completed entry or the running timer. */
export const BoundaryNext = Schema.Union([
  Schema.TaggedStruct("Entry", { entryId: Schema.String }),
  Schema.TaggedStruct("Running", { taskId: Schema.String }),
]);
export type BoundaryNext = typeof BoundaryNext.Type;

/**
 * Moves the boundary between `previousEntryId` and `next` to `atMs` in one
 * atomic write, closing any break between them. When both sides belong to the
 * same task, they are stitched into one continuous entry or running segment.
 */
export const ShiftBoundary = Schema.TaggedStruct("ShiftBoundary", {
  previousEntryId: Schema.String,
  next: BoundaryNext,
  atMs: Millis,
});

/**
 * Opens a break (`startMs` to `endMs`) between `previousEntryId` and `next`,
 * trimming the previous entry's end to `startMs` and moving the next segment's
 * start to `endMs`.
 */
export const InsertBreak = Schema.TaggedStruct("InsertBreak", {
  previousEntryId: Schema.String,
  next: BoundaryNext,
  startMs: Millis,
  endMs: Millis,
});

/**
 * Splits a completed entry or running segment around a break (`startMs` to
 * `endMs`), keeping the task's time before `startMs` and after `endMs`.
 */
export const SplitEntryWithBreak = Schema.TaggedStruct("SplitEntryWithBreak", {
  target: BoundaryNext,
  startMs: Millis,
  endMs: Millis,
});

/**
 * Carries unfinished tasks to today. Like every command, it first stops a
 * timer left running at midnight.
 */
export const DayChange = Schema.TaggedStruct("DayChange", {});

/** Saves the schedule version starting on its `effectiveFrom`, replacing one that starts that day. */
export const SetWorkSchedule = Schema.TaggedStruct("SetWorkSchedule", { schedule: WorkSchedule });
export const DeleteWorkSchedule = Schema.TaggedStruct("DeleteWorkSchedule", { effectiveFrom: Day });

/**
 * What `source` holds for the days `from` to `to`, replacing what is saved of
 * it there: entries are added or updated by their id, and a saved one that
 * touches the range and is not among them is removed (it was cancelled or
 * moved away). Entries of other sources and entries outside the range stay.
 * The user's own entries (`OWN_TIME_OFF`) are never replaced this way.
 */
export const ReplaceTimeOff = Schema.TaggedStruct("ReplaceTimeOff", {
  source: Schema.String,
  from: Day,
  to: Day,
  entries: Schema.Array(TimeOffEntry),
});

/**
 * Saves time off the user enters, under `id`, replacing their entry with that
 * id: every day from `startDay` to `endDay`, each by `portion` (`minutes` for
 * `hours` only). `kind` names it ("Vacation"); blank, it is "Time off". Days
 * already over are allowed: the balance follows.
 */
export const SaveTimeOff = Schema.TaggedStruct("SaveTimeOff", {
  id: Schema.String,
  startDay: Day,
  endDay: Day,
  portion: TimeOffPortion,
  minutes: TimeOffEntry.fields.minutes,
  kind: Schema.String,
});
/** Deletes time off the user entered; an integration's is never touched. */
export const DeleteTimeOff = Schema.TaggedStruct("DeleteTimeOff", { id: Schema.String });

/** Sets where the balance starts, or with `null` stops counting it. */
export const SetBalanceStart = Schema.TaggedStruct("SetBalanceStart", { start: Schema.NullOr(BalanceStart) });
/** Saves a correction under its id, replacing one with that id. */
export const SaveBalanceCorrection = Schema.TaggedStruct("SaveBalanceCorrection", { correction: BalanceCorrection });
export const DeleteBalanceCorrection = Schema.TaggedStruct("DeleteBalanceCorrection", { id: Schema.String });
/**
 * Says that a working day without time and without time off is right as it
 * is (`checked`), so it is no longer pointed out, or takes that back. The day
 * counts the same either way.
 */
export const SetDayChecked = Schema.TaggedStruct("SetDayChecked", { day: Day, checked: Schema.Boolean });

export const Command = Schema.Union([
  CreateTask,
  UpdateTask,
  DeleteTask,
  ReorderTask,
  SetLabels,
  CreateLabel,
  AddLabelByName,
  Start,
  Pause,
  CorrectRunningStart,
  DiscardRunningSegment,
  Finish,
  Reopen,
  Plan,
  Unplan,
  Reschedule,
  Reorder,
  ClearWorkedDay,
  AddTimeEntry,
  EditTimeEntry,
  DeleteTimeEntry,
  ShiftBoundary,
  InsertBreak,
  SplitEntryWithBreak,
  DayChange,
  SetWorkSchedule,
  DeleteWorkSchedule,
  ReplaceTimeOff,
  SaveTimeOff,
  DeleteTimeOff,
  SetBalanceStart,
  SaveBalanceCorrection,
  DeleteBalanceCorrection,
  SetDayChecked,
  SetPresence,
]);
export type Command = typeof Command.Type;
