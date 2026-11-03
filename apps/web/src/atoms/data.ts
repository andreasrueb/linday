import type { CycleItem, CycleItemStatus } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { TaskChanges, TaskInput } from "@/data/Tasks";
import type { MoveInput, PlanOptions } from "@/data/CycleItems";
import type { CleanupType, Snapshot } from "@/data/Admin";
import type { TableName } from "@/data/schema";
import { Admin, CycleItems, Cycles, Labels, Stats, Tasks, TimeEntries } from "@/data/services";
import { live, runtime } from "./runtime";
import { todayAtom } from "./today";

// ---------------------------------------------------------------------------
// Queries: AsyncResult atoms that refresh when their tables change
// ---------------------------------------------------------------------------

export const tasksAtom = Atom.family((filter: "all" | "backlog") =>
  runtime.atom(Tasks.use((tasks) => tasks.list({ backlog: filter === "backlog" }))).pipe(live(`tasks:${filter}`)),
);

export const taskAtom = Atom.family((id: string) =>
  runtime.atom(Tasks.use((tasks) => tasks.get(id))).pipe(live(`task:${id}`)),
);

export const labelsAtom = runtime.atom(Labels.use((labels) => labels.list)).pipe(live("labels"));

export const cycleItemsAtom = Atom.family((cycleId: string) =>
  runtime.atom(CycleItems.use((items) => items.list(cycleId))).pipe(live(`cycleItems:${cycleId}`)),
);

export const taskCycleItemsAtom = Atom.family((taskId: string) =>
  runtime.atom(CycleItems.use((items) => items.listForTask(taskId))).pipe(live(`taskCycleItems:${taskId}`)),
);

export const cycleStatsAtom = runtime.atom(Stats.use((stats) => stats.cycles())).pipe(live("cycleStats"));

export const cycleTimeEntriesAtom = Atom.family((cycleId: string) =>
  runtime.atom(Stats.use((stats) => stats.cycleTimeEntries(cycleId))).pipe(live(`cycleTimeEntries:${cycleId}`)),
);

export const recentCycleTimeEntriesAtom = Atom.family((excludeCycleId: string) =>
  runtime.atom(Stats.use((stats) => stats.recentCycleTimeEntries(excludeCycleId))).pipe(
    live(`recentCycleTimeEntries:${excludeCycleId}`),
  ),
);

export const tableRowsAtom = Atom.family((table: TableName) =>
  runtime.atom(Admin.use((admin) => admin.listTable(table))).pipe(live(`tableRows:${table}`)),
);

/**
 * Carries unfinished items over to today; re-runs when the day changes.
 * Succeeds with the day it ran for.
 */
export const startupAtom = runtime.atom((get) =>
  Effect.gen(function* () {
    const day = yield* get.result(todayAtom);
    yield* Cycles.use((cycles) => cycles.rollover);
    return day;
  }),
).pipe(Atom.withLabel("startup"));

// ---------------------------------------------------------------------------
// Mutations. All run concurrently: a new call must not interrupt (and so roll
// back) one still running.
// ---------------------------------------------------------------------------

const concurrent = { concurrent: true } as const;

export const createTaskFn = runtime.fn(
  (input: TaskInput) => Tasks.use((tasks) => tasks.create(input)),
  concurrent,
).pipe(Atom.withLabel("createTask"));
export const updateTaskFn = runtime.fn(
  ({ id, changes }: { id: string; changes: TaskChanges }) => Tasks.use((tasks) => tasks.update(id, changes)),
  concurrent,
).pipe(Atom.withLabel("updateTask"));
export const deleteTaskFn = runtime.fn((id: string) => Tasks.use((tasks) => tasks.delete(id)), concurrent).pipe(Atom.withLabel("deleteTask"));
export const addLabelFn = runtime.fn(
  ({ taskId, labelId }: { taskId: string; labelId: string }) =>
    Tasks.use((tasks) => tasks.addLabel(taskId, labelId)),
  concurrent,
).pipe(Atom.withLabel("addLabel"));
export const removeLabelFn = runtime.fn(
  ({ taskId, labelId }: { taskId: string; labelId: string }) =>
    Tasks.use((tasks) => tasks.removeLabel(taskId, labelId)),
  concurrent,
).pipe(Atom.withLabel("removeLabel"));
export const createLabelFn = runtime.fn(
  (input: { name: string; color: string }) => Labels.use((labels) => labels.create(input)),
  concurrent,
).pipe(Atom.withLabel("createLabel"));

export const assignFn = runtime.fn(
  ({ taskId, cycleId, options }: { taskId: string; cycleId: string; options?: PlanOptions }) =>
    CycleItems.use((items) => items.assign(taskId, cycleId, options)),
  concurrent,
).pipe(Atom.withLabel("assign"));
export const unassignFn = runtime.fn(
  ({ taskId, cycleId }: { taskId: string; cycleId: string }) =>
    CycleItems.use((items) => items.unassign(taskId, cycleId)),
  concurrent,
).pipe(Atom.withLabel("unassign"));
export const rescheduleFn = runtime.fn(
  ({ id, cycleId, options }: { id: string; cycleId: string; options?: PlanOptions }) =>
    CycleItems.use((items) => items.reschedule(id, cycleId, options)),
  concurrent,
).pipe(Atom.withLabel("reschedule"));
export const moveItemFn = runtime.fn(
  ({ id, input }: { id: string; input: MoveInput }) => CycleItems.use((items) => items.move(id, input)),
  concurrent,
).pipe(Atom.withLabel("moveItem"));

export const createTimeEntryFn = runtime.fn(
  ({ cycleItemId, startedAt, endedAt }: { cycleItemId: string; startedAt: string; endedAt: string }) =>
    TimeEntries.use((entries) => entries.create(cycleItemId, { startedAt, endedAt })),
  concurrent,
).pipe(Atom.withLabel("createTimeEntry"));
export const updateTimeEntryFn = runtime.fn(
  (input: { cycleItemId: string; id: string; startedAt: string; endedAt: string | null }) =>
    TimeEntries.use((entries) =>
      entries.update(input.cycleItemId, input.id, { startedAt: input.startedAt, endedAt: input.endedAt }),
    ),
  concurrent,
).pipe(Atom.withLabel("updateTimeEntry"));
export const deleteTimeEntryFn = runtime.fn(
  ({ cycleItemId, id }: { cycleItemId: string; id: string }) =>
    TimeEntries.use((entries) => entries.delete(cycleItemId, id)),
  concurrent,
).pipe(Atom.withLabel("deleteTimeEntry"));

export const exportJsonFn = runtime.fn(() => Admin.use((admin) => admin.exportJson), concurrent).pipe(Atom.withLabel("exportJson"));
export const parseSnapshotFn = runtime.fn(
  (json: string) => Admin.use((admin) => admin.parseSnapshot(json)),
  concurrent,
).pipe(Atom.withLabel("parseSnapshot"));
export const importSnapshotFn = runtime.fn(
  ({ snapshot, dryRun }: { snapshot: Snapshot; dryRun: boolean }) =>
    Admin.use((admin) => admin.importSnapshot(snapshot, { dryRun })),
  concurrent,
).pipe(Atom.withLabel("importSnapshot"));
export const analyzeCleanupFn = runtime.fn(() => Admin.use((admin) => admin.analyzeCleanup), concurrent).pipe(Atom.withLabel("analyzeCleanup"));
export const applyCleanupFn = runtime.fn(
  ({ types, dryRun }: { types: ReadonlyArray<CleanupType>; dryRun: boolean }) =>
    Admin.use((admin) => admin.applyCleanup(types, { dryRun })),
  concurrent,
).pipe(Atom.withLabel("applyCleanup"));
export const resetAllDataFn = runtime.fn(() => Admin.use((admin) => admin.resetAllData), concurrent).pipe(Atom.withLabel("resetAllData"));
export const deleteRowsFn = runtime.fn(
  ({ table, ids }: { table: Exclude<TableName, "task_labels">; ids: ReadonlyArray<string> }) =>
    Admin.use((admin) => admin.deleteRows(table, ids)),
  concurrent,
).pipe(Atom.withLabel("deleteRows"));

// ---------------------------------------------------------------------------
// The day board, with moves shown before they are saved
// ---------------------------------------------------------------------------

export interface BoardMove {
  readonly id: string;
  readonly status: CycleItemStatus;
  readonly position: number;
}

/** Apply a move to a board: starting an item pauses the other one in progress. */
export const applyBoardMove = (items: ReadonlyArray<CycleItem>, move: BoardMove): CycleItem[] =>
  items.map((item) =>
    item.id === move.id
      ? { ...item, status: move.status, position: move.position }
      : move.status === "in_progress" && item.status === "in_progress"
        ? { ...item, status: "todo" }
        : item,
  );

/** A day's items, showing pending moves until the database confirms them. */
export const boardAtom = Atom.family((cycleId: string) =>
  Atom.optimistic(cycleItemsAtom(cycleId)).pipe(Atom.withLabel(`board:${cycleId}`)),
);

/** Move an item on a day's board; the board updates at once. */
export const moveOnBoardFn = Atom.family((cycleId: string) =>
  Atom.optimisticFn(boardAtom(cycleId), {
    reducer: (current, move: BoardMove) => AsyncResult.map(current, (items) => applyBoardMove(items, move)),
    fn: runtime.fn(
      (move: BoardMove) =>
        CycleItems.use((items) => items.move(move.id, { status: move.status, position: move.position })),
      concurrent,
    ),
  }),
);
