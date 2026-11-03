import * as Schema from "effect/Schema";

/** Status of a task on one day (a cycle item). */
export const CycleItemStatus = Schema.Literals(["todo", "in_progress", "done"]);
export type CycleItemStatus = typeof CycleItemStatus.Type;

/** Overall status of a task, derived from its cycle items. */
export const TaskStatus = Schema.Literals(["backlog", "planned", "in_progress", "done"]);
export type TaskStatus = typeof TaskStatus.Type;

export const Label = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
});
export type Label = typeof Label.Type;

export const TimeEntry = Schema.Struct({
  id: Schema.String,
  cycleItemId: Schema.String,
  startedAt: Schema.String,
  /** null while the timer runs. */
  endedAt: Schema.NullOr(Schema.String),
  durationSeconds: Schema.NullOr(Schema.Number),
});
export type TimeEntry = typeof TimeEntry.Type;

export const Task = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  estimateMinutes: Schema.NullOr(Schema.Number),
  position: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  status: TaskStatus,
  labels: Schema.Array(Label),
});
export type Task = typeof Task.Type;

/** A task planned for one day (cycle). */
export const CycleItem = Schema.Struct({
  id: Schema.String,
  taskId: Schema.String,
  cycleId: Schema.String,
  status: CycleItemStatus,
  estimateMinutes: Schema.NullOr(Schema.Number),
  position: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  task: Task,
  timeEntries: Schema.Array(TimeEntry),
});
export type CycleItem = typeof CycleItem.Type;

export const CycleStat = Schema.Struct({
  cycleId: Schema.String,
  totalItems: Schema.Number,
  completedItems: Schema.Number,
  inProgressItems: Schema.Number,
  todoItems: Schema.Number,
  totalEstimateMinutes: Schema.Number,
  completedEstimateMinutes: Schema.Number,
  totalTrackedSeconds: Schema.Number,
});
export type CycleStat = typeof CycleStat.Type;

/** A time entry with the task and item it belongs to, for cycle charts. */
export const CycleTimeEntry = Schema.Struct({
  id: Schema.String,
  cycleItemId: Schema.String,
  taskTitle: Schema.String,
  cycleItemStatus: CycleItemStatus,
  estimateMinutes: Schema.NullOr(Schema.Number),
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
  durationSeconds: Schema.NullOr(Schema.Number),
});
export type CycleTimeEntry = typeof CycleTimeEntry.Type;
