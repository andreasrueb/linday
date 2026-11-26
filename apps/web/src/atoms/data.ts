import type { Command, IntervalTime } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { Snapshot } from "@/data/Admin";
import type { TableName } from "@/data/schema";
import { Admin, Commands, Reads } from "@/data/services";
import { projectBoard } from "@/lib/boardProjection";
import { addDays } from "@/lib/time";
import { live, runtime } from "./runtime";
import { todayAtom } from "./today";

// ---------------------------------------------------------------------------
// Queries: AsyncResult atoms that refresh when a table they read changes
// ---------------------------------------------------------------------------

const BOARD_TABLES: ReadonlyArray<TableName> = [
  "tasks",
  "task_days",
  "time_entries",
  "task_transitions",
  "task_labels",
  "labels",
];

/** A day's board as saved, with each task's time on that day. */
const savedBoardAtom = Atom.family((day: string) =>
  runtime.atom(Reads.use((reads) => reads.board(day))).pipe(live(`board:${day}`, BOARD_TABLES)),
);

/** A day's board, showing a move at once and the saved board once it is written. */
export const boardAtom = Atom.family((day: string) =>
  Atom.optimistic(savedBoardAtom(day)).pipe(Atom.withLabel(`optimisticBoard:${day}`)),
);

/** Commands dropped on a day's board, with the time they were dropped at. */
export interface BoardMove {
  readonly commands: ReadonlyArray<Command>;
  readonly nowMs: number;
}

const localZone = DateTime.zoneMakeLocal();

/** Runs a board move, showing its result on `day`'s board before it is saved. */
export const moveOnBoardFn = Atom.family((day: string) =>
  Atom.optimisticFn(boardAtom(day), {
    reducer: (current, move: BoardMove) =>
      AsyncResult.map(current, (items) => projectBoard(items, move.commands, day, move.nowMs, localZone)),
    fn: runtime.fn((move: BoardMove) => Commands.use((commands) => commands.executeAll(move.commands)), concurrent),
  }).pipe(Atom.withLabel(`moveOnBoard:${day}`)),
);

/** Number of days the planning view shows, starting today. */
export const PLANNING_DAYS = 10;

/** The boards of the planning days starting at `from`. */
export const planningAtom = Atom.family((from: string) =>
  runtime
    .atom(Reads.use((reads) => reads.planning(from, addDays(from, PLANNING_DAYS - 1))))
    .pipe(live(`planning:${from}`, BOARD_TABLES)),
);

/** Unfinished tasks with nothing planned today or later. */
export const backlogAtom = Atom.family((today: string) =>
  runtime
    .atom(Reads.use((reads) => reads.backlog(today)))
    .pipe(live(`backlog:${today}`, ["tasks", "task_days", "time_entries", "task_labels", "labels"])),
);

/** Every task with the day it is next planned for, for the command palette. */
export const paletteTasksAtom = Atom.family((today: string) =>
  runtime
    .atom(Reads.use((reads) => reads.palette(today)))
    .pipe(live(`paletteTasks:${today}`, ["tasks", "task_days", "time_entries", "task_labels", "labels"])),
);

/** A task with its days and entries; `None` once it is deleted. */
export const taskAtom = Atom.family((id: string) =>
  runtime.atom(Reads.use((reads) => reads.task(id))).pipe(live(`task:${id}`, BOARD_TABLES)),
);

export const statsAtom = runtime
  .atom(Reads.use((reads) => reads.stats()))
  .pipe(live("stats", ["tasks", "task_days", "time_entries", "task_transitions"]));

export const dayChartAtom = Atom.family((day: string) =>
  runtime.atom(Reads.use((reads) => reads.dayChart(day))).pipe(live(`dayChart:${day}`, ["tasks", "time_entries"])),
);

export const recentEntriesAtom = Atom.family((day: string) =>
  runtime
    .atom(Reads.use((reads) => reads.recentEntries(day)))
    .pipe(live(`recentEntries:${day}`, ["tasks", "time_entries"])),
);

export const runningTimerAtom = runtime
  .atom(Reads.use((reads) => reads.running))
  .pipe(live("runningTimer", ["tasks"]));

/** Every version of the work schedule; empty while the default applies. */
export const workSchedulesAtom = runtime
  .atom(Reads.use((reads) => reads.workSchedules))
  .pipe(live("workSchedules", ["work_schedules"]));

/** Every saved time off; empty while loading and without a source that has any. */
export const timeOffAtom = runtime.atom(Reads.use((reads) => reads.timeOff)).pipe(live("timeOff", ["time_off"]));

/** The task worked on last, to continue after a pause; `null` when it is done. */
/** What the balance is computed from, besides the schedule and time off. */
export const balanceAtom = runtime
  .atom(Reads.use((reads) => reads.balance))
  .pipe(
    live("balance", [
      "balance_start",
      "balance_corrections",
      "balance_checked_days",
      "time_entries",
      "everhour_days",
      "integration_connections",
    ]),
  );

export const lastWorkedAtom = runtime
  .atom(Reads.use((reads) => reads.lastWorked))
  .pipe(live("lastWorked", ["time_entries", "tasks"]));

export const labelsAtom = runtime.atom(Reads.use((reads) => reads.labels)).pipe(live("labels", ["labels"]));

export const tableRowsAtom = Atom.family((table: TableName) =>
  runtime.atom(Admin.use((admin) => admin.listTable(table))).pipe(live(`tableRows:${table}`, [table])),
);

/**
 * Stops a timer left running at midnight and carries unfinished tasks to
 * today; runs again whenever the day changes. Succeeds with the day it ran for.
 * A refused day change (e.g. the clock is behind recorded time) is skipped, not
 * a reason to keep the app from opening.
 */
export const startupAtom = runtime
  .atom((get) =>
    Effect.gen(function* () {
      const day = yield* get.result(todayAtom);
      yield* Commands.use((commands) => commands.execute({ _tag: "DayChange" })).pipe(
        Effect.catchTag("CommandRejected", () => Effect.void),
      );
      return day;
    }),
  )
  .pipe(Atom.withLabel("startup"));

// ---------------------------------------------------------------------------
// Commands. All run concurrently: a new call must not interrupt (and so roll
// back) one still running.
// ---------------------------------------------------------------------------

const concurrent = { concurrent: true } as const;

/** Runs any command; fails with `CommandRejected` when it is refused. */
export const commandFn = runtime
  .fn((command: Command) => Commands.use((commands) => commands.execute(command)), concurrent)
  .pipe(Atom.withLabel("command"));

/** Runs several commands as one: if one is refused, none of them is written. */
export const commandsFn = runtime
  .fn((commands: ReadonlyArray<Command>) => Commands.use((service) => service.executeAll(commands)), concurrent)
  .pipe(Atom.withLabel("commands"));

const newId = Effect.gen(function* () {
  return yield* (yield* SecureRandom.SecureRandom).uuidV4();
});

/** Saves a balance correction; a new one (without `id`) gets its id here. */
export const saveCorrectionFn = runtime
  .fn(
    (input: { readonly id?: string | undefined; readonly day: string; readonly minutes: number; readonly note: string }) =>
      Effect.gen(function* () {
        const commands = yield* Commands;
        const id = input.id ?? (yield* newId);
        yield* commands.execute({
          _tag: "SaveBalanceCorrection",
          correction: { id, day: input.day, minutes: input.minutes, note: input.note },
        });
      }),
    concurrent,
  )
  .pipe(Atom.withLabel("saveCorrection"));

/** Creates a task at the end of the backlog, optionally labelled, planned and started; succeeds with its id. */
export const createTaskFn = runtime
  .fn(
    (input: {
      readonly title: string;
      readonly description?: string | undefined;
      readonly estimateMinutes?: number | undefined;
      readonly labelId?: string | undefined;
      readonly day?: string | undefined;
      readonly start?: boolean | undefined;
    }) =>
      Effect.gen(function* () {
        const commands = yield* Commands;
        const id = yield* newId;
        yield* commands.execute({
          _tag: "CreateTask",
          id,
          title: input.title,
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.estimateMinutes === undefined ? {} : { estimateMinutes: input.estimateMinutes }),
        });
        if (input.labelId !== undefined) {
          yield* commands.execute({ _tag: "SetLabels", taskId: id, labelIds: [input.labelId] });
        }
        if (input.day !== undefined) yield* commands.execute({ _tag: "Plan", taskId: id, day: input.day });
        if (input.start === true) yield* commands.execute({ _tag: "Start", taskId: id });
        return id;
      }),
    concurrent,
  )
  .pipe(Atom.withLabel("createTask"));

export const createLabelFn = runtime
  .fn(
    (input: { readonly name: string; readonly color: string }) =>
      Effect.gen(function* () {
        const id = yield* newId;
        yield* (yield* Commands).execute({ _tag: "CreateLabel", id, ...input });
        return id;
      }),
    concurrent,
  )
  .pipe(Atom.withLabel("createLabel"));

export const addTimeEntryFn = runtime
  .fn(
    (input: { readonly taskId: string; readonly time: typeof IntervalTime.Type }) =>
      Effect.gen(function* () {
        const id = yield* newId;
        yield* (yield* Commands).execute({ _tag: "AddTimeEntry", id, taskId: input.taskId, time: input.time });
      }),
    concurrent,
  )
  .pipe(Atom.withLabel("addTimeEntry"));

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

export const exportJsonFn = runtime
  .fn(() => Admin.use((admin) => admin.exportJson), concurrent)
  .pipe(Atom.withLabel("exportJson"));
export const parseSnapshotFn = runtime
  .fn((json: string) => Admin.use((admin) => admin.parseSnapshot(json)), concurrent)
  .pipe(Atom.withLabel("parseSnapshot"));
export const importSnapshotFn = runtime
  .fn(
    ({ snapshot, dryRun }: { snapshot: Snapshot; dryRun: boolean }) =>
      Admin.use((admin) => admin.importSnapshot(snapshot, { dryRun })),
    concurrent,
  )
  .pipe(Atom.withLabel("importSnapshot"));
export const resetAllDataFn = runtime
  .fn(() => Admin.use((admin) => admin.resetAllData), concurrent)
  .pipe(Atom.withLabel("resetAllData"));

/** A rejected command's reason tag, or `undefined` for any other error. */
export const rejectionReason = (error: unknown): string | undefined => {
  const decoded = Schema.decodeUnknownOption(Schema.Struct({ reason: Schema.Struct({ _tag: Schema.String }) }))(error);
  return decoded._tag === "Some" ? decoded.value.reason._tag : undefined;
};
