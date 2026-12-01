import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as Query from "@effect/ui/Query";
import { CommandRejected, IntervalTime, Label, Command as LindayCommand, Minutes } from "@linday/shared";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  ChartEntry,
  DayChart,
  LastWorked,
  PaletteTask,
  PlannedDay,
  RunningTimer,
  Stats,
  TaskDetail,
  TaskSummary,
} from "@/data/Reads";
import type { TableName } from "@/data/schema";
import { Commands, Reads } from "@/data/services";
import { firstLineOf } from "@/lib/cause";
import { today } from "@/lib/time";
import { BOARD_TABLES } from "./board";
import { liveRead } from "./live";

/** What the backlog and the palette are read from. */
const TASK_LIST_TABLES: ReadonlyArray<TableName> = ["tasks", "task_days", "time_entries", "task_labels", "labels"];

/** Unfinished tasks with nothing planned on `today` or later, in backlog order. */
export class GetBacklog extends Query.StreamService<GetBacklog>()("data/GetBacklog", {
  args: { today: Schema.String },
  success: Schema.Array(TaskSummary),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(TASK_LIST_TABLES, ({ today }: { readonly today: string }) => reads.backlog(today));
    }),
  );
}

/** How many tasks the backlog holds on `today`, for the top bar. */
export class GetBacklogCount extends Query.StreamService<GetBacklogCount>()("data/GetBacklogCount", {
  args: { today: Schema.String },
  success: Schema.Int,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["tasks", "task_days"], ({ today }: { readonly today: string }) => reads.backlogCount(today));
    }),
  );
}

/** Whether there is any task at all, for the first-run empty state. */
export class GetHasTasks extends Query.StreamService<GetHasTasks>()("data/GetHasTasks", {
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["tasks"], () => reads.hasTasks);
    }),
  );
}

/** Every task, done ones too, with the day it is next planned for, for the command palette. */
export class GetPaletteTasks extends Query.StreamService<GetPaletteTasks>()("data/GetPaletteTasks", {
  args: { today: Schema.String },
  success: Schema.Array(PaletteTask),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(TASK_LIST_TABLES, ({ today }: { readonly today: string }) => reads.palette(today));
    }),
  );
}

/** A task with its days and entries; `None` once it is deleted. */
export class GetTask extends Query.StreamService<GetTask>()("data/GetTask", {
  args: { id: Schema.String },
  success: Schema.Option(TaskDetail),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(
        BOARD_TABLES,
        ({ id }: { readonly id: string }) => reads.task(id),
      );
    }),
  );
}

/** Statistics per day that has plans, time or completions, with the running timer. */
export class GetStats extends Query.StreamService<GetStats>()("data/GetStats", { success: Stats }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["tasks", "task_days", "time_entries", "task_transitions"], () => reads.stats());
    }),
  );
}

/** Each day from `from` on with tasks planned for it, and how many, for choosing a day to plan for. */
export class GetPlannedDays extends Query.StreamService<GetPlannedDays>()("data/GetPlannedDays", {
  args: { from: Schema.String },
  success: Schema.Array(PlannedDay),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(
        ["task_days"],
        ({ from }: { readonly from: string }) => reads.plannedDays(from),
      );
    }),
  );
}

/** A day's entries with their task, and the running timer, for its chart. */
export class GetDayChart extends Query.StreamService<GetDayChart>()("data/GetDayChart", {
  args: { day: Schema.String },
  success: DayChart,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(
        ["tasks", "time_entries"],
        ({ day }: { readonly day: string }) => reads.dayChart(day),
      );
    }),
  );
}

/** The entries of the latest days with time before `day`. */
export class GetRecentEntries extends Query.StreamService<GetRecentEntries>()("data/GetRecentEntries", {
  args: { day: Schema.String },
  success: Schema.Array(ChartEntry),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(
        ["tasks", "time_entries"],
        ({ day }: { readonly day: string }) => reads.recentEntries(day),
      );
    }),
  );
}

/** The running timer, or `null`. */
export class GetRunningTimer extends Query.StreamService<GetRunningTimer>()("data/GetRunningTimer", {
  success: Schema.NullOr(RunningTimer),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["tasks"], () => reads.running);
    }),
  );
}

/** The task worked on last, to continue after a pause; `null` when it is done. */
export class GetLastWorked extends Query.StreamService<GetLastWorked>()("data/GetLastWorked", {
  success: Schema.NullOr(LastWorked),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["time_entries", "tasks"], () => reads.lastWorked);
    }),
  );
}

/** Every label, by name. */
export class GetLabels extends Query.StreamService<GetLabels>()("data/GetLabels", {
  success: Schema.Array(Label),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["labels"], () => reads.labels);
    }),
  );
}

// ---------------------------------------------------------------------------
// Writes. Each can be refused with `CommandRejected`, so an issue site maps
// it with `Command.match` and shows `reason._tag`.
// All run concurrently (the default): a new run never interrupts one in progress.
// ---------------------------------------------------------------------------

/** Runs one command. */
export class RunCommand extends Command.Service<RunCommand>()("data/RunCommand", {
  args: { command: LindayCommand },
  success: Schema.Void,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Commands.useSync((commands) => ({ command }: { readonly command: LindayCommand }) => commands.execute(command)),
  );
}

/** Answers a write with nothing, refused or not: a refusal leaves the data as shown. */
export const ignoreRefusal = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

/** Answers a refusal with `failed` and its reason's tag, a success with nothing. */
export const reportRefusal = <M>(failed: (reason: string) => M) =>
  Command.match({
    onSuccess: () => Component.noop,
    onFailure: (rejected: CommandRejected) => failed(rejected.reason._tag),
  });

/** Runs one change; a refusal changes nothing. */
export const runIgnoringRefusal = (command: LindayCommand) => RunCommand.make({ command }).pipe(ignoreRefusal);

/** Why the day could not be started: the first line of the cause, such as a write that died. */
export class StartDayFailed extends Schema.TaggedError<StartDayFailed>()("StartDayFailed", {
  reason: Schema.String,
}) {}

/**
 * Reads today's date and runs the day change for it: stops a timer left
 * running at midnight and carries unfinished tasks to today; succeeds with the
 * day. A refused day change (e.g. the clock is behind recorded time) is
 * skipped, not a reason to keep the app from opening; any other failure,
 * a defect too, is a `StartDayFailed`: the error screen at launch, a notice later.
 */
export class StartDay extends Command.Service<StartDay>()("data/StartDay", {
  success: Schema.String,
  error: StartDayFailed,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const commands = yield* Commands;
      const zone = yield* DateTime.CurrentTimeZone;
      return Effect.fn("StartDay")(
        function* () {
          const day = yield* today;
          yield* commands
            .execute({ _tag: "DayChange" })
            .pipe(Effect.catchTag("CommandRejected", () => Effect.void));
          return day;
        },
        Effect.provideService(DateTime.CurrentTimeZone, zone),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.fail(new StartDayFailed({ reason: firstLineOf(cause) })),
        ),
      );
    }),
  );
}

/**
 * Gives the task the label with the typed name, created when no label has
 * it (`AddLabelByName` in `decide`): one write, so nothing is lost when the
 * picker goes while it runs, and the task's labels are read as they are then.
 */
export class AddLabelByName extends Command.Service<AddLabelByName>()("data/AddLabelByName", {
  args: { taskId: Schema.String, name: Schema.String, color: Schema.String },
  success: Schema.Void,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const commands = yield* Commands;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fn("AddLabelByName")(function* (input: {
        readonly taskId: string;
        readonly name: string;
        readonly color: string;
      }) {
        const labelId = yield* random.uuidV4();
        yield* commands.execute({ _tag: "AddLabelByName", labelId, ...input });
      });
    }),
  );
}

/** Runs several commands as one: if one is refused, none is written. */
export class RunCommands extends Command.Service<RunCommands>()("data/RunCommands", {
  args: { commands: Schema.Array(LindayCommand) },
  success: Schema.Void,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Commands.useSync((service) => ({ commands }: { readonly commands: ReadonlyArray<LindayCommand> }) =>
      Effect.asVoid(service.executeAll(commands)),
    ),
  );
}

/**
 * Creates a task at the end of the backlog, optionally described, estimated,
 * labelled, planned and started, as one write; succeeds with its id.
 */
export class CreateTask extends Command.Service<CreateTask>()("data/CreateTask", {
  args: {
    title: Schema.String,
    description: Schema.optional(Schema.String),
    estimateMinutes: Schema.optional(Minutes),
    labelId: Schema.optional(Schema.String),
    day: Schema.optional(Schema.String),
    start: Schema.optional(Schema.Boolean),
  },
  success: Schema.String,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const commands = yield* Commands;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fn("CreateTask")(function* (input: {
        readonly title: string;
        readonly description?: string | undefined;
        readonly estimateMinutes?: number | undefined;
        readonly labelId?: string | undefined;
        readonly day?: string | undefined;
        readonly start?: boolean | undefined;
      }) {
        // The id is known up front, so the steps are one write: all of them or none.
        const id = yield* random.uuidV4();
        yield* commands.executeAll([
          {
            _tag: "CreateTask",
            id,
            title: input.title,
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.estimateMinutes === undefined ? {} : { estimateMinutes: input.estimateMinutes }),
          },
          ...(input.labelId === undefined ? [] : [{ _tag: "SetLabels" as const, taskId: id, labelIds: [input.labelId] }]),
          ...(input.day === undefined ? [] : [{ _tag: "Plan" as const, taskId: id, day: input.day }]),
          ...(input.start === true ? [{ _tag: "Start" as const, taskId: id }] : []),
        ]);
        return id;
      });
    }),
  );
}

/**
 * Creates the task the create dialog submitted, with the label of the list it
 * was opened from, planned for `day` when given; a refusal changes nothing.
 */
export const createSubmitted = (
  submitted: {
    readonly title: string;
    readonly description?: string | undefined;
    readonly estimateMinutes?: number | undefined;
  },
  labelId: string | null = null,
  day: string | null = null,
) =>
  CreateTask.make({
    title: submitted.title,
    ...(submitted.description === undefined ? {} : { description: submitted.description }),
    ...(submitted.estimateMinutes === undefined ? {} : { estimateMinutes: submitted.estimateMinutes }),
    ...(labelId === null ? {} : { labelId }),
    ...(day === null ? {} : { day }),
  }).pipe(ignoreRefusal);

/**
 * Creates a task titled as the search typed; `succeeded` clears the search, a
 * refused title stays to be changed. Either way `settled` ends the busy state.
 */
export const createFromSearch = <M>(title: string, settled: { readonly succeeded: M; readonly failed: M }) =>
  CreateTask.make({ title }).pipe(
    Command.match({ onSuccess: () => settled.succeeded, onFailure: () => settled.failed }),
  );

/** Adds a time entry over an interval to a task. */
export class AddTimeEntry extends Command.Service<AddTimeEntry>()("data/AddTimeEntry", {
  args: { taskId: Schema.String, time: IntervalTime },
  success: Schema.Void,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const commands = yield* Commands;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fn("AddTimeEntry")(function* (input: {
        readonly taskId: string;
        readonly time: typeof IntervalTime.Type;
      }) {
        const id = yield* random.uuidV4();
        yield* commands.execute({ _tag: "AddTimeEntry", id, taskId: input.taskId, time: input.time });
      });
    }),
  );
}
