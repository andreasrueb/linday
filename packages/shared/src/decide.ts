import type * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import { dayOf, nextMidnight, splitAtMidnights, startOfDay } from "./calendar";
import type { Change, TaskContent } from "./changes";
import type { Command, Origin, Placement } from "./commands";
import type {
  BalanceCorrection,
  BalanceStart,
  DayKind,
  Label,
  Task,
  TaskDay,
  TaskPresence,
  TaskStatus,
  TimeEntry,
  TimeOff,
  WorkSchedule,
} from "./model";
import { dayKindRank, isInterval, isPlanKind, labelNameKey, OWN_TIME_OFF } from "./model";
import { nothingOwned, type Ownership, ownershipViolation } from "./ownership";
import { CommandRejected, type RejectionReason } from "./rejection";
import { DEFAULT_WORK_SCHEDULE, sameSchedule, sameTimeOff, scheduleProblem, timeOffProblem } from "./schedule";

/** What `decide` knows about one task. */
export interface TaskSnapshot {
  readonly task: Task;
  readonly days: ReadonlyArray<TaskDay>;
  readonly entries: ReadonlyArray<TimeEntry>;
  /** Days with a status transition of this task. */
  readonly transitionDays: ReadonlyArray<string>;
  readonly labelIds: ReadonlyArray<string>;
}

/**
 * The rows a command needs, loaded by the executor. A task missing from
 * `tasks` is treated as not existing.
 */
export interface Context {
  /** Every task the command may touch: the target, the running task, carry-over candidates. */
  readonly tasks: ReadonlyMap<string, TaskSnapshot>;
  /** The running task; its snapshot is in `tasks`. */
  readonly runningTaskId: string | null;
  /** All rows, of any task, on each day the command places a row on. */
  readonly dayRows: ReadonlyMap<string, ReadonlyArray<TaskDay>>;
  /** Every task's backlog position. */
  readonly taskPositions: ReadonlyArray<{ readonly id: string; readonly position: number }>;
  /** Entries the command names by id. */
  readonly entries: ReadonlyMap<string, TimeEntry>;
  /** Interval entries of any task that intersect the interval the command writes. */
  readonly overlapping: ReadonlyArray<TimeEntry>;
  /** The latest end of any interval entry. */
  readonly latestIntervalEndMs: number | null;
  readonly labels: ReadonlyArray<Label>;
  /** Every version of the work schedule, for the commands that change it. */
  readonly workSchedules: ReadonlyArray<WorkSchedule>;
  /** Every saved time off, of any source, for the commands about time off. */
  readonly timeOff: ReadonlyArray<TimeOff>;
  /** Where the balance starts, for the commands about the balance. */
  readonly balanceStart: BalanceStart | null;
  readonly balanceCorrections: ReadonlyArray<BalanceCorrection>;
  /** Days without time said to be right, for `SetDayChecked`. */
  readonly checkedDays: ReadonlyArray<string>;
  readonly ownership: Ownership;
}

export const emptyContext: Context = {
  tasks: new Map(),
  runningTaskId: null,
  dayRows: new Map(),
  taskPositions: [],
  entries: new Map(),
  overlapping: [],
  latestIntervalEndMs: null,
  labels: [],
  workSchedules: [],
  timeOff: [],
  balanceStart: null,
  balanceCorrections: [],
  checkedDays: [],
  ownership: nothingOwned,
};

export interface Env {
  readonly nowMs: number;
  readonly zone: DateTime.TimeZone;
  readonly origin: Origin;
  /** Prefix for ids `decide` creates (timer entries, split segments). */
  readonly idPrefix: string;
}

const GAP = 1000;

/** Thrown inside `decide` only; turned into a failed result at the top. */
class Rejection {
  constructor(readonly reason: RejectionReason) {}
}

const reject = (reason: RejectionReason): never => {
  throw new Rejection(reason);
};

/** The command's view of the database, updated as it emits changes. */
class Draft {
  readonly changes: Change[] = [];
  readonly today: string;
  private nextId = 0;
  private runningId: string | null;
  private readonly tasks = new Map<string, Task>();
  private readonly rows = new Map<string, Map<string, TaskDay>>();
  private readonly rowDays = new Map<string, Set<string>>();
  private readonly entries = new Map<string, TimeEntry>();
  /** Entries this command inserted, which `ctx.overlapping` cannot know about. */
  private readonly inserted: TimeEntry[] = [];
  private readonly transitionDays = new Map<string, Set<string>>();
  private readonly positions = new Map<string, number>();

  constructor(
    readonly ctx: Context,
    readonly env: Env,
  ) {
    this.today = dayOf(env.nowMs, env.zone);
    this.runningId = ctx.runningTaskId;
    if (this.runningId !== null && !ctx.tasks.has(this.runningId)) {
      throw new Error(`decide: running task ${this.runningId} is not in the context`);
    }
    for (const rows of ctx.dayRows.values()) for (const row of rows) this.putRow(row);
    for (const entry of ctx.entries.values()) this.entries.set(entry.id, entry);
    for (const snapshot of ctx.tasks.values()) {
      this.tasks.set(snapshot.task.id, snapshot.task);
      for (const row of snapshot.days) this.putRow(row);
      for (const entry of snapshot.entries) this.entries.set(entry.id, entry);
      this.transitionDays.set(snapshot.task.id, new Set(snapshot.transitionDays));
    }
    for (const { id, position } of ctx.taskPositions) this.positions.set(id, position);
  }

  get now() {
    return this.env.nowMs;
  }

  emit(change: Change) {
    this.changes.push(change);
  }

  newId(): string {
    return `${this.env.idPrefix}:${this.nextId++}`;
  }

  // Tasks ------------------------------------------------------------------

  findTask(taskId: string): Task | undefined {
    return this.tasks.get(taskId);
  }

  task(taskId: string): Task {
    return this.tasks.get(taskId) ?? reject({ _tag: "TaskNotFound", taskId });
  }

  snapshot(taskId: string): TaskSnapshot | undefined {
    return this.ctx.tasks.get(taskId);
  }

  allTasks(): Iterable<Task> {
    return this.tasks.values();
  }

  isRunning(taskId: string): boolean {
    return this.runningId === taskId;
  }

  running(): Task | undefined {
    return this.runningId === null ? undefined : this.tasks.get(this.runningId);
  }

  private update(task: Task) {
    this.tasks.set(task.id, task);
  }

  setStatus(taskId: string, to: TaskStatus) {
    const task = this.task(taskId);
    if (task.status === to) return;
    const doneAtMs = to === "done" ? this.now : null;
    const doneDay = to === "done" ? this.today : null;
    this.emit({ _tag: "SetStatus", taskId, from: task.status, to, doneAtMs, doneDay });
    this.emit({ _tag: "AppendTransition", taskId, from: task.status, to, atMs: this.now, day: this.today });
    this.transitionDays.get(taskId)?.add(this.today) ?? this.transitionDays.set(taskId, new Set([this.today]));
    this.update({ ...task, status: to, doneAtMs, doneDay });
  }

  setPresence(taskId: string, to: TaskPresence) {
    const task = this.task(taskId);
    this.emit({ _tag: "SetTaskPresence", taskId, from: task.presence, to });
    this.update({ ...task, presence: to });
  }

  /** Starts `taskId`'s timer now, pausing the running task first. */
  startTimer(taskId: string) {
    const task = this.task(taskId);
    if (this.isRunning(taskId)) return;
    if (this.ctx.latestIntervalEndMs !== null && this.ctx.latestIntervalEndMs > this.now) {
      reject({ _tag: "ClockMovedBackwards" });
    }
    const other = this.running();
    if (other !== undefined) this.pause(other.id, this.now);
    if (task.status === "ready") this.setStatus(taskId, "started");
    this.emit({ _tag: "StartTimer", taskId, atMs: this.now });
    this.update({ ...this.task(taskId), runningSinceMs: this.now });
    this.runningId = taskId;
    this.ensureDay(taskId, this.today, "worked");
  }

  /** Closes the running segment at `atMs`, one entry per local day. */
  pause(taskId: string, atMs: number, midnight = false) {
    const task = this.task(taskId);
    const since = task.runningSinceMs;
    if (since === null || !this.isRunning(taskId)) return;
    if (this.now < since) reject({ _tag: "ClockMovedBackwards" });
    if (atMs < since || atMs > this.now) reject({ _tag: "InvalidInterval" });
    for (const segment of splitAtMidnights(since, atMs, this.env.zone)) {
      this.insertEntry({
        id: this.newId(),
        taskId,
        day: segment.day,
        startedAtMs: segment.startedAtMs,
        endedAtMs: segment.endedAtMs,
        durationMs: segment.endedAtMs - segment.startedAtMs,
        source: "timer",
      });
    }
    this.stopTimer(taskId, atMs, false, midnight);
  }

  stopTimer(taskId: string, atMs: number, discarded: boolean, midnight = false) {
    const task = this.task(taskId);
    if (task.runningSinceMs === null) return;
    this.emit({ _tag: "StopTimer", taskId, startedAtMs: task.runningSinceMs, atMs, discarded, midnight });
    this.update({ ...task, runningSinceMs: null });
    this.runningId = null;
  }

  correctTimerStart(taskId: string, to: number) {
    const task = this.task(taskId);
    if (task.runningSinceMs === null || task.runningSinceMs === to) return;
    this.emit({ _tag: "CorrectTimerStart", taskId, from: task.runningSinceMs, to });
    this.update({ ...task, runningSinceMs: to });
  }

  /** Puts `taskId` right after `afterTaskId` in the backlog order (first with `null`). */
  placeTask(taskId: string, afterTaskId: string | null) {
    const ordered = [...this.positions]
      .filter(([id]) => id !== taskId)
      .map(([id, position]) => ({ key: id, position }))
      .sort(byPosition);
    const placed = place(ordered, taskId, afterTaskId);
    for (const { key, position } of placed.renumbered) {
      this.emit({ _tag: "SetTaskPosition", taskId: key, position });
      this.positions.set(key, position);
    }
    if (this.positions.get(taskId) !== placed.position) {
      this.emit({ _tag: "SetTaskPosition", taskId, position: placed.position });
      this.positions.set(taskId, placed.position);
    }
  }

  lastTaskPosition(): number | null {
    let last: number | null = null;
    for (const position of this.positions.values()) if (last === null || position > last) last = position;
    return last;
  }

  // Day rows ---------------------------------------------------------------

  private putRow(row: TaskDay) {
    const byTask = this.rows.get(row.day) ?? new Map<string, TaskDay>();
    byTask.set(row.taskId, row);
    this.rows.set(row.day, byTask);
    const days = this.rowDays.get(row.taskId) ?? new Set<string>();
    days.add(row.day);
    this.rowDays.set(row.taskId, days);
  }

  private removeRow(row: TaskDay) {
    this.rows.get(row.day)?.delete(row.taskId);
    this.rowDays.get(row.taskId)?.delete(row.day);
  }

  row(taskId: string, day: string): TaskDay | undefined {
    return this.rows.get(day)?.get(taskId);
  }

  rowsOf(taskId: string): TaskDay[] {
    return [...(this.rowDays.get(taskId) ?? [])]
      .map((day) => this.row(taskId, day))
      .filter((row): row is TaskDay => row !== undefined)
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /** The rows shown on `day`'s board, without `exceptTaskId`, in board order. */
  private visibleRows(day: string, exceptTaskId: string) {
    return [...(this.rows.get(day)?.values() ?? [])]
      .filter((row) => row.kind !== "unplanned" && row.taskId !== exceptTaskId)
      .map((row) => ({ key: row.taskId, position: row.position }))
      .sort(byPosition);
  }

  appendPosition(day: string, exceptTaskId: string): number {
    const visible = this.visibleRows(day, exceptTaskId);
    const last = visible.at(-1);
    return last === undefined ? GAP : last.position + GAP;
  }

  /** The position for `taskId` on `day` after `placement`, renumbering the day if needed. */
  placeOnDay(taskId: string, day: string, placement: Placement): number {
    const placed = place(this.visibleRows(day, taskId), taskId, placement.afterTaskId);
    for (const { key, position } of placed.renumbered) {
      const row = this.row(key, day);
      if (row !== undefined) this.updateRow(row, { ...row, position });
    }
    return placed.position;
  }

  insertRow(row: TaskDay) {
    this.emit({ _tag: "InsertDay", row });
    this.putRow(row);
  }

  updateRow(before: TaskDay, after: TaskDay) {
    if (before.kind === after.kind && before.position === after.position && before.plannedMinutes === after.plannedMinutes) {
      return;
    }
    this.emit({ _tag: "UpdateDay", before, after });
    this.putRow(after);
  }

  deleteRow(row: TaskDay) {
    this.emit({ _tag: "DeleteDay", row });
    this.removeRow(row);
  }

  /** Makes sure `taskId` has a row on `day` of at least `kind`. */
  ensureDay(taskId: string, day: string, kind: DayKind) {
    const row = this.row(taskId, day);
    if (row === undefined) {
      this.insertRow({
        taskId,
        day,
        kind,
        position: this.appendPosition(day, taskId),
        plannedMinutes: null,
        createdAtMs: this.now,
      });
      return;
    }
    if (dayKindRank(kind) <= dayKindRank(row.kind)) return;
    const position = row.kind === "unplanned" ? this.appendPosition(day, taskId) : row.position;
    this.updateRow(row, { ...row, kind, position, plannedMinutes: isPlanKind(kind) ? row.plannedMinutes : null });
  }

  /** The task has time, a running segment or a status transition on `day`. */
  hasActivity(taskId: string, day: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.taskId === taskId && entry.day === day) return true;
    }
    const task = this.task(taskId);
    if (this.isRunning(taskId) && task.runningSinceMs !== null) {
      if (dayOf(task.runningSinceMs, this.env.zone) <= day && day <= this.today) return true;
    }
    return this.transitionDays.get(taskId)?.has(day) ?? false;
  }

  // Entries ----------------------------------------------------------------

  insertEntry(entry: TimeEntry) {
    this.emit({ _tag: "InsertEntry", entry });
    this.entries.set(entry.id, entry);
    this.inserted.push(entry);
    this.ensureDay(entry.taskId, entry.day, "worked");
  }

  updateEntry(before: TimeEntry, after: TimeEntry) {
    this.emit({ _tag: "UpdateEntry", before, after });
    this.entries.set(after.id, after);
  }

  deleteEntry(entry: TimeEntry) {
    this.emit({ _tag: "DeleteEntry", entry });
    this.entries.delete(entry.id);
  }

  /** Rejects an interval that intersects another entry or the running segment. */
  checkNoOverlap(startMs: number, endMs: number, exceptEntryId: string | null) {
    this.checkNoOverlapExcept(startMs, endMs, exceptEntryId === null ? new Set() : new Set([exceptEntryId]), false);
  }

  /** Rejects an interval that intersects any entry not in `exceptIds` (or the running segment unless ignored). */
  checkNoOverlapExcept(startMs: number, endMs: number, exceptIds: ReadonlySet<string>, ignoreRunning: boolean) {
    for (const entry of [...this.ctx.overlapping, ...this.inserted]) {
      if (exceptIds.has(entry.id) || !isInterval(entry)) continue;
      if (startMs < entry.endedAtMs && entry.startedAtMs < endMs) reject({ _tag: "TimeOverlap" });
    }
    if (!ignoreRunning) {
      const since = this.running()?.runningSinceMs ?? null;
      if (since !== null && startMs < this.now && since < endMs) reject({ _tag: "TimeOverlap" });
    }
  }
}

interface Ordered {
  readonly key: string;
  readonly position: number;
}

const byPosition = (a: Ordered, b: Ordered) => a.position - b.position || a.key.localeCompare(b.key);

/**
 * Where `key` goes in `ordered` (which does not contain it) right after
 * `afterKey`, first for `null`, last when `afterKey` is not in the list. When
 * no position fits strictly between the neighbours, the list is renumbered.
 */
const place = (
  ordered: ReadonlyArray<Ordered>,
  key: string,
  afterKey: string | null,
): { readonly position: number; readonly renumbered: ReadonlyArray<Ordered> } => {
  const found = afterKey === null ? -1 : ordered.findIndex((row) => row.key === afterKey);
  const index = afterKey !== null && found === -1 ? ordered.length : found + 1;
  const prev = ordered[index - 1];
  const next = ordered[index];
  const candidate =
    prev === undefined
      ? next === undefined
        ? GAP
        : next.position - GAP
      : next === undefined
        ? prev.position + GAP
        : (prev.position + next.position) / 2;
  const fits =
    Number.isFinite(candidate) &&
    (prev === undefined || prev.position < candidate) &&
    (next === undefined || candidate < next.position);
  if (fits) return { position: candidate, renumbered: [] };
  const order = [...ordered.slice(0, index).map((row) => row.key), key, ...ordered.slice(index).map((row) => row.key)];
  const renumbered = order
    .map((k, i) => ({ key: k, position: (i + 1) * GAP }))
    .filter((row) => row.key !== key && ordered.find((o) => o.key === row.key)?.position !== row.position);
  return { position: (order.indexOf(key) + 1) * GAP, renumbered };
};

const sameContent = (a: TaskContent, b: TaskContent) =>
  a.title === b.title && a.description === b.description && a.estimateMinutes === b.estimateMinutes;

const contentOf = (task: Task): TaskContent => ({
  title: task.title,
  description: task.description,
  estimateMinutes: task.estimateMinutes,
});

const run = (command: Command, draft: Draft): void => {
  const { ctx, env } = draft;
  switch (command._tag) {
    case "CreateTask": {
      const content: TaskContent = {
        title: command.title.trim(),
        description: command.description ?? null,
        estimateMinutes: command.estimateMinutes ?? null,
      };
      const presence = command.presence ?? "listed";
      if (presence === "booked" && env.origin._tag === "User") reject({ _tag: "IntegrationOnly" });
      const existing = draft.findTask(command.id);
      if (existing !== undefined) {
        if (!sameContent(contentOf(existing), content)) reject({ _tag: "IdConflict", id: command.id });
        return;
      }
      const last = draft.lastTaskPosition();
      draft.emit({
        _tag: "InsertTask",
        task: {
          id: command.id,
          ...content,
          position: last === null ? GAP : last + GAP,
          status: "ready",
          runningSinceMs: null,
          doneAtMs: null,
          doneDay: null,
          createdAtMs: draft.now,
          updatedAtMs: draft.now,
          presence,
        },
      });
      return;
    }
    case "UpdateTask": {
      const task = draft.task(command.taskId);
      const before = contentOf(task);
      const after: TaskContent = {
        title: command.title === undefined ? before.title : command.title.trim(),
        description: command.description === undefined ? before.description : command.description,
        estimateMinutes: command.estimateMinutes === undefined ? before.estimateMinutes : command.estimateMinutes,
      };
      if (sameContent(before, after)) return;
      draft.emit({ _tag: "UpdateTaskContent", taskId: task.id, before, after, updatedAtMs: draft.now });
      return;
    }
    case "DeleteTask": {
      const task = draft.findTask(command.taskId);
      if (task === undefined) return;
      if (draft.isRunning(task.id)) draft.stopTimer(task.id, draft.now, true);
      draft.emit({
        _tag: "DeleteTask",
        task,
        entries: draft.snapshot(task.id)?.entries ?? [],
        days: draft.rowsOf(task.id),
      });
      return;
    }
    case "ReorderTask": {
      draft.task(command.taskId);
      draft.placeTask(command.taskId, command.afterTaskId);
      return;
    }
    case "SetLabels": {
      draft.task(command.taskId);
      const known = new Set(ctx.labels.map((label) => label.id));
      for (const labelId of command.labelIds) {
        if (!known.has(labelId)) reject({ _tag: "LabelNotFound", labelId });
      }
      const after = [...new Set(command.labelIds)];
      const before = draft.snapshot(command.taskId)?.labelIds ?? [];
      const same = before.length === after.length && after.every((id) => before.includes(id));
      if (!same) draft.emit({ _tag: "SetTaskLabels", taskId: command.taskId, before, after });
      return;
    }
    case "CreateLabel": {
      const name = command.name.trim();
      const nameKey = labelNameKey(name);
      const existing = ctx.labels.find((label) => label.id === command.id);
      if (existing !== undefined) {
        if (existing.name !== name || existing.color !== command.color) reject({ _tag: "IdConflict", id: command.id });
        return;
      }
      if (ctx.labels.some((label) => label.nameKey === nameKey)) reject({ _tag: "LabelExists", name });
      draft.emit({ _tag: "InsertLabel", label: { id: command.id, name, nameKey, color: command.color } });
      return;
    }
    case "AddLabelByName": {
      draft.task(command.taskId);
      const name = command.name.trim();
      const nameKey = labelNameKey(name);
      let labelId = ctx.labels.find((label) => label.nameKey === nameKey)?.id;
      if (labelId === undefined) {
        if (ctx.labels.some((label) => label.id === command.labelId)) reject({ _tag: "IdConflict", id: command.labelId });
        labelId = command.labelId;
        draft.emit({ _tag: "InsertLabel", label: { id: labelId, name, nameKey, color: command.color } });
      }
      const before = draft.snapshot(command.taskId)?.labelIds ?? [];
      if (!before.includes(labelId)) {
        draft.emit({ _tag: "SetTaskLabels", taskId: command.taskId, before, after: [...before, labelId] });
      }
      return;
    }
    case "Start": {
      const task = draft.task(command.taskId);
      if (task.status === "done") reject({ _tag: "TaskIsDone", taskId: task.id });
      draft.startTimer(task.id);
      return;
    }
    case "Pause": {
      draft.task(command.taskId);
      if (!draft.isRunning(command.taskId)) return;
      draft.pause(command.taskId, command.atMs ?? draft.now);
      return;
    }
    case "CorrectRunningStart": {
      const task = draft.task(command.taskId);
      if (!draft.isRunning(task.id)) reject({ _tag: "NotRunning", taskId: task.id });
      if (command.atMs > draft.now) reject({ _tag: "InvalidInterval" });
      if (command.atMs < startOfDay(draft.today, env.zone)) reject({ _tag: "CrossesMidnight" });
      if (ctx.latestIntervalEndMs !== null && ctx.latestIntervalEndMs > command.atMs) {
        reject({ _tag: "ClockMovedBackwards" });
      }
      draft.correctTimerStart(task.id, command.atMs);
      return;
    }
    case "DiscardRunningSegment": {
      draft.task(command.taskId);
      if (draft.isRunning(command.taskId)) draft.stopTimer(command.taskId, draft.now, true);
      return;
    }
    case "Finish": {
      const task = draft.task(command.taskId);
      if (task.status === "done") return;
      draft.pause(task.id, draft.now);
      draft.setStatus(task.id, "done");
      draft.ensureDay(task.id, draft.today, "worked");
      for (const row of draft.rowsOf(task.id)) {
        if (row.day <= draft.today) continue;
        if (!draft.hasActivity(task.id, row.day)) {
          draft.deleteRow(row);
        } else if (dayKindRank(row.kind) > dayKindRank("worked")) {
          draft.updateRow(row, { ...row, kind: "worked", plannedMinutes: null });
        }
      }
      return;
    }
    case "Reopen": {
      const task = draft.task(command.taskId);
      if (task.status !== "done") return;
      draft.setStatus(task.id, "started");
      draft.ensureDay(task.id, draft.today, "carried");
      return;
    }
    case "Plan": {
      plan(draft, command.taskId, command.day, command.plannedMinutes, command.placement);
      return;
    }
    case "Unplan": {
      draft.task(command.taskId);
      unplan(draft, command.taskId, command.day);
      return;
    }
    case "Reschedule": {
      if (command.from === command.to) return;
      const source = draft.row(command.taskId, command.from);
      const target = draft.row(command.taskId, command.to);
      plan(
        draft,
        command.taskId,
        command.to,
        target === undefined ? (source?.plannedMinutes ?? null) : undefined,
        target === undefined ? command.placement : undefined,
      );
      unplan(draft, command.taskId, command.from);
      return;
    }
    case "Reorder": {
      draft.task(command.taskId);
      const row = draft.row(command.taskId, command.day);
      if (row === undefined || row.kind === "unplanned") return;
      draft.updateRow(row, { ...row, position: draft.placeOnDay(command.taskId, command.day, command.placement) });
      return;
    }
    case "ClearWorkedDay": {
      if (env.origin._tag !== "Integration") reject({ _tag: "IntegrationOnly" });
      const task = draft.task(command.taskId);
      const row = draft.row(task.id, command.day);
      if (row === undefined || row.kind !== "worked" || task.doneDay === command.day) return;
      if (draft.hasActivity(task.id, command.day)) return;
      draft.deleteRow(row);
      return;
    }
    case "AddTimeEntry": {
      addTimeEntry(draft, command);
      return;
    }
    case "EditTimeEntry": {
      const entry = ctx.entries.get(command.entryId) ?? reject({ _tag: "EntryNotFound", entryId: command.entryId });
      const time = command.time;
      if ((time._tag === "Interval") !== isInterval(entry)) {
        reject({ _tag: "EntryShapeMismatch", entryId: entry.id });
      }
      if (time._tag === "Duration") {
        if (time.durationMs !== entry.durationMs) {
          draft.updateEntry(entry, { ...entry, durationMs: time.durationMs });
        }
        return;
      }
      const { startedAtMs, endedAtMs } = time;
      if (!(startedAtMs < endedAtMs && endedAtMs <= draft.now)) reject({ _tag: "InvalidInterval" });
      if (endedAtMs > nextMidnight(startedAtMs, env.zone)) reject({ _tag: "CrossesMidnight" });
      if (startedAtMs === entry.startedAtMs && endedAtMs === entry.endedAtMs) return;
      draft.checkNoOverlap(startedAtMs, endedAtMs, entry.id);
      const after: TimeEntry = {
        ...entry,
        day: dayOf(startedAtMs, env.zone),
        startedAtMs,
        endedAtMs,
        durationMs: endedAtMs - startedAtMs,
      };
      draft.updateEntry(entry, after);
      draft.ensureDay(entry.taskId, after.day, "worked");
      return;
    }
    case "DeleteTimeEntry": {
      const entry = ctx.entries.get(command.entryId);
      if (entry !== undefined) draft.deleteEntry(entry);
      return;
    }
    case "ShiftBoundary": {
      const prev =
        ctx.entries.get(command.previousEntryId) ?? reject({ _tag: "EntryNotFound", entryId: command.previousEntryId });
      if (!isInterval(prev)) return reject({ _tag: "EntryShapeMismatch", entryId: prev.id });
      const { atMs, next } = command;
      if (next._tag === "Entry") {
        if (next.entryId === prev.id) return reject({ _tag: "InvalidInterval" });
        const nextEntry = ctx.entries.get(next.entryId) ?? reject({ _tag: "EntryNotFound", entryId: next.entryId });
        if (!isInterval(nextEntry)) return reject({ _tag: "EntryShapeMismatch", entryId: nextEntry.id });
        if (!(prev.startedAtMs < atMs && atMs < nextEntry.endedAtMs && nextEntry.endedAtMs <= draft.now)) {
          return reject({ _tag: "InvalidInterval" });
        }
        if (nextEntry.endedAtMs > nextMidnight(prev.startedAtMs, env.zone)) return reject({ _tag: "CrossesMidnight" });
        draft.checkNoOverlapExcept(prev.startedAtMs, nextEntry.endedAtMs, new Set([prev.id, nextEntry.id]), false);
        if (prev.taskId === nextEntry.taskId) {
          // Same task touching: stitch into a single continuous entry.
          draft.updateEntry(prev, {
            ...prev,
            endedAtMs: nextEntry.endedAtMs,
            durationMs: nextEntry.endedAtMs - prev.startedAtMs,
          });
          draft.deleteEntry(nextEntry);
          return;
        }
        if (prev.endedAtMs !== atMs) {
          draft.updateEntry(prev, { ...prev, endedAtMs: atMs, durationMs: atMs - prev.startedAtMs });
        }
        if (nextEntry.startedAtMs !== atMs) {
          const day = dayOf(atMs, env.zone);
          draft.updateEntry(nextEntry, {
            ...nextEntry,
            day,
            startedAtMs: atMs,
            durationMs: nextEntry.endedAtMs - atMs,
          });
          draft.ensureDay(nextEntry.taskId, day, "worked");
        }
        return;
      }
      const task = draft.task(next.taskId);
      if (!draft.isRunning(task.id) || task.runningSinceMs === null) return reject({ _tag: "NotRunning", taskId: task.id });
      if (!(prev.startedAtMs < atMs && atMs <= draft.now)) return reject({ _tag: "InvalidInterval" });
      if (prev.startedAtMs < startOfDay(draft.today, env.zone)) return reject({ _tag: "CrossesMidnight" });
      draft.checkNoOverlapExcept(prev.startedAtMs, draft.now, new Set([prev.id]), true);
      if (prev.taskId === task.id) {
        // Same task touching running segment: stitch into the running timer.
        draft.deleteEntry(prev);
        draft.correctTimerStart(task.id, prev.startedAtMs);
        return;
      }
      if (prev.endedAtMs !== atMs) {
        draft.updateEntry(prev, { ...prev, endedAtMs: atMs, durationMs: atMs - prev.startedAtMs });
      }
      if (task.runningSinceMs !== atMs) {
        draft.correctTimerStart(task.id, atMs);
      }
      return;
    }
    case "InsertBreak": {
      const prev =
        ctx.entries.get(command.previousEntryId) ?? reject({ _tag: "EntryNotFound", entryId: command.previousEntryId });
      if (!isInterval(prev)) return reject({ _tag: "EntryShapeMismatch", entryId: prev.id });
      const { startMs, endMs, next } = command;
      if (!(startMs < endMs)) return reject({ _tag: "InvalidInterval" });
      if (next._tag === "Entry") {
        if (next.entryId === prev.id) return reject({ _tag: "InvalidInterval" });
        const nextEntry = ctx.entries.get(next.entryId) ?? reject({ _tag: "EntryNotFound", entryId: next.entryId });
        if (!isInterval(nextEntry)) return reject({ _tag: "EntryShapeMismatch", entryId: nextEntry.id });
        if (!(prev.startedAtMs < startMs && endMs < nextEntry.endedAtMs && nextEntry.endedAtMs <= draft.now)) {
          return reject({ _tag: "InvalidInterval" });
        }
        if (nextEntry.endedAtMs > nextMidnight(prev.startedAtMs, env.zone)) return reject({ _tag: "CrossesMidnight" });
        const except = new Set([prev.id, nextEntry.id]);
        draft.checkNoOverlapExcept(prev.startedAtMs, startMs, except, false);
        draft.checkNoOverlapExcept(endMs, nextEntry.endedAtMs, except, false);
        if (prev.endedAtMs !== startMs) {
          draft.updateEntry(prev, { ...prev, endedAtMs: startMs, durationMs: startMs - prev.startedAtMs });
        }
        if (nextEntry.startedAtMs !== endMs) {
          const day = dayOf(endMs, env.zone);
          draft.updateEntry(nextEntry, {
            ...nextEntry,
            day,
            startedAtMs: endMs,
            durationMs: nextEntry.endedAtMs - endMs,
          });
          draft.ensureDay(nextEntry.taskId, day, "worked");
        }
        return;
      }
      const task = draft.task(next.taskId);
      if (!draft.isRunning(task.id) || task.runningSinceMs === null) return reject({ _tag: "NotRunning", taskId: task.id });
      if (!(prev.startedAtMs < startMs && endMs <= draft.now)) return reject({ _tag: "InvalidInterval" });
      if (prev.startedAtMs < startOfDay(draft.today, env.zone)) return reject({ _tag: "CrossesMidnight" });
      const except = new Set([prev.id]);
      draft.checkNoOverlapExcept(prev.startedAtMs, startMs, except, true);
      draft.checkNoOverlapExcept(endMs, draft.now, except, true);
      if (prev.endedAtMs !== startMs) {
        draft.updateEntry(prev, { ...prev, endedAtMs: startMs, durationMs: startMs - prev.startedAtMs });
      }
      if (task.runningSinceMs !== endMs) {
        draft.correctTimerStart(task.id, endMs);
      }
      return;
    }
    case "SplitEntryWithBreak": {
      const { target, startMs, endMs } = command;
      if (!(startMs < endMs)) return reject({ _tag: "InvalidInterval" });
      if (target._tag === "Entry") {
        const entry = ctx.entries.get(target.entryId) ?? reject({ _tag: "EntryNotFound", entryId: target.entryId });
        if (!isInterval(entry)) return reject({ _tag: "EntryShapeMismatch", entryId: entry.id });
        if (!(entry.startedAtMs < startMs && endMs < entry.endedAtMs && entry.endedAtMs <= draft.now)) {
          return reject({ _tag: "InvalidInterval" });
        }
        draft.updateEntry(entry, { ...entry, endedAtMs: startMs, durationMs: startMs - entry.startedAtMs });
        draft.insertEntry({
          id: draft.newId(),
          taskId: entry.taskId,
          day: entry.day,
          startedAtMs: endMs,
          endedAtMs: entry.endedAtMs,
          durationMs: entry.endedAtMs - endMs,
          source: entry.source,
        });
        return;
      }
      const task = draft.task(target.taskId);
      if (!draft.isRunning(task.id) || task.runningSinceMs === null) return reject({ _tag: "NotRunning", taskId: task.id });
      const since = task.runningSinceMs;
      if (!(since < startMs && endMs <= draft.now)) return reject({ _tag: "InvalidInterval" });
      if (since < startOfDay(draft.today, env.zone)) return reject({ _tag: "CrossesMidnight" });
      draft.insertEntry({
        id: draft.newId(),
        taskId: task.id,
        day: draft.today,
        startedAtMs: since,
        endedAtMs: startMs,
        durationMs: startMs - since,
        source: "timer",
      });
      draft.correctTimerStart(task.id, endMs);
      return;
    }
    case "DayChange": {
      dayChange(draft);
      return;
    }
    case "SetWorkSchedule": {
      const after = command.schedule;
      const problem = scheduleProblem(after);
      if (problem !== null) reject({ _tag: "InvalidSchedule", message: problem });
      const before = ctx.workSchedules.find((version) => version.effectiveFrom === after.effectiveFrom) ?? null;
      if (before !== null && sameSchedule(before, after)) return;
      // The first saved version would also cover every earlier day: keep the default for those.
      if (ctx.workSchedules.length === 0 && after.effectiveFrom > DEFAULT_WORK_SCHEDULE.effectiveFrom) {
        draft.emit({ _tag: "PutWorkSchedule", before: null, after: DEFAULT_WORK_SCHEDULE });
      }
      draft.emit({ _tag: "PutWorkSchedule", before, after });
      return;
    }
    case "DeleteWorkSchedule": {
      const schedule = ctx.workSchedules.find((version) => version.effectiveFrom === command.effectiveFrom);
      if (schedule !== undefined) draft.emit({ _tag: "DeleteWorkSchedule", schedule });
      return;
    }
    case "ReplaceTimeOff": {
      const { source, from, to, entries } = command;
      const invalid = (message: string) => reject({ _tag: "InvalidTimeOff", message });
      if (source === OWN_TIME_OFF) invalid("Time off entered in linday is not replaced by a source.");
      if (to < from) invalid("The range ends before it starts.");
      const listed = new Set<string>();
      for (const entry of entries) {
        const problem = timeOffProblem(entry);
        if (problem !== null) invalid(problem);
        if (listed.has(entry.sourceId)) invalid(`Time off ${entry.sourceId} is listed twice.`);
        listed.add(entry.sourceId);
      }
      const saved = ctx.timeOff.filter((timeOff) => timeOff.source === source);
      const savedById = new Map(saved.map((timeOff) => [timeOff.sourceId, timeOff]));
      for (const entry of entries) {
        const after: TimeOff = { source, ...entry };
        // Found by id wherever it was saved, so an entry moved into the range is not added twice.
        const before = savedById.get(entry.sourceId) ?? null;
        if (before === null || !sameTimeOff(before, after)) draft.emit({ _tag: "PutTimeOff", before, after });
      }
      // Gone from the source: cancelled, or moved out of the range, where a later range finds it again.
      for (const timeOff of saved) {
        if (!listed.has(timeOff.sourceId) && timeOff.startDay <= to && timeOff.endDay >= from) {
          draft.emit({ _tag: "DeleteTimeOff", timeOff });
        }
      }
      return;
    }
    case "SaveTimeOff": {
      const invalid = (message: string) => reject({ _tag: "InvalidTimeOff", message });
      if (command.endDay < command.startDay) invalid("The last day is before the first.");
      if (command.portion === "hours" && command.minutes === null) invalid("Enter the hours off.");
      if (command.portion !== "hours" && command.minutes !== null) invalid("Only time off by the hour has hours.");
      const kind = command.kind.trim();
      const after: TimeOff = {
        source: OWN_TIME_OFF,
        sourceId: command.id,
        startDay: command.startDay,
        endDay: command.endDay,
        portion: command.portion,
        minutes: command.minutes,
        weekends: "include",
        kind: kind === "" ? "Time off" : kind,
        note: null,
      };
      const before = ownTimeOff(ctx, command.id);
      if (before === null || !sameTimeOff(before, after)) draft.emit({ _tag: "PutTimeOff", before, after });
      return;
    }
    case "DeleteTimeOff": {
      const timeOff = ownTimeOff(ctx, command.id);
      if (timeOff !== null) draft.emit({ _tag: "DeleteTimeOff", timeOff });
      return;
    }
    case "SetBalanceStart": {
      const before = ctx.balanceStart;
      const after = command.start;
      if (after === null) {
        if (before !== null) draft.emit({ _tag: "DeleteBalanceStart", start: before });
        return;
      }
      if (before !== null && sameBalanceStart(before, after)) return;
      draft.emit({ _tag: "PutBalanceStart", before, after });
      return;
    }
    case "SaveBalanceCorrection": {
      const after = command.correction;
      if (after.minutes === 0) reject({ _tag: "InvalidBalance", message: "A correction needs hours to add or take off." });
      const before = ctx.balanceCorrections.find((correction) => correction.id === after.id) ?? null;
      if (before !== null && sameCorrection(before, after)) return;
      draft.emit({ _tag: "PutBalanceCorrection", before, after });
      return;
    }
    case "DeleteBalanceCorrection": {
      const correction = ctx.balanceCorrections.find((saved) => saved.id === command.id);
      if (correction !== undefined) draft.emit({ _tag: "DeleteBalanceCorrection", correction });
      return;
    }
    case "SetPresence": {
      if (env.origin._tag === "User") reject({ _tag: "IntegrationOnly" });
      const task = draft.task(command.taskId);
      if (task.presence !== command.presence) draft.setPresence(task.id, command.presence);
      return;
    }
    case "SetDayChecked": {
      const saved = ctx.checkedDays.includes(command.day);
      if (command.checked && !saved) draft.emit({ _tag: "InsertCheckedDay", day: command.day });
      if (!command.checked && saved) draft.emit({ _tag: "DeleteCheckedDay", day: command.day });
      return;
    }
  }
};

/** The user's own entry with `id`; an integration's entry under the same id is another entry. */
const ownTimeOff = (ctx: Context, id: string): TimeOff | null =>
  ctx.timeOff.find((saved) => saved.source === OWN_TIME_OFF && saved.sourceId === id) ?? null;

const sameBalanceStart = (a: BalanceStart, b: BalanceStart): boolean =>
  a.firstDay === b.firstDay && a.openingMinutes === b.openingMinutes && a.note === b.note;

const sameCorrection = (a: BalanceCorrection, b: BalanceCorrection): boolean =>
  a.day === b.day && a.minutes === b.minutes && a.note === b.note;

const plan = (
  draft: Draft,
  taskId: string,
  day: string,
  plannedMinutes: number | null | undefined,
  placement: Placement | undefined,
) => {
  const task = draft.task(taskId);
  if (task.status === "done") reject({ _tag: "TaskIsDone", taskId });
  const row = draft.row(taskId, day);
  if (row === undefined) {
    draft.insertRow({
      taskId,
      day,
      kind: "planned",
      position: placement === undefined ? draft.appendPosition(day, taskId) : draft.placeOnDay(taskId, day, placement),
      plannedMinutes: plannedMinutes ?? null,
      createdAtMs: draft.now,
    });
    return;
  }
  const position =
    placement !== undefined
      ? draft.placeOnDay(taskId, day, placement)
      : row.kind === "unplanned"
        ? draft.appendPosition(day, taskId)
        : row.position;
  draft.updateRow(row, {
    ...row,
    kind: "planned",
    position,
    plannedMinutes: plannedMinutes === undefined ? row.plannedMinutes : plannedMinutes,
  });
};

const unplan = (draft: Draft, taskId: string, day: string) => {
  if (draft.row(taskId, day) === undefined) return;
  if (draft.isRunning(taskId) && day === draft.today) draft.pause(taskId, draft.now);
  const row = draft.row(taskId, day);
  if (row === undefined || row.kind === "unplanned") return;
  if (draft.hasActivity(taskId, day) || day <= draft.today) {
    draft.updateRow(row, { ...row, kind: "unplanned", plannedMinutes: null });
  } else {
    draft.deleteRow(row);
  }
};

const addTimeEntry = (draft: Draft, command: Extract<Command, { _tag: "AddTimeEntry" }>) => {
  const { ctx, env } = draft;
  const task = draft.task(command.taskId);
  const time = command.time;
  const existing = ctx.entries.get(command.id);
  if (existing !== undefined) {
    const same =
      existing.taskId === task.id &&
      (time._tag === "Duration"
        ? !isInterval(existing) && existing.day === time.day && existing.durationMs === time.durationMs
        : existing.startedAtMs === time.startedAtMs);
    if (!same) reject({ _tag: "IdConflict", id: command.id });
    return;
  }
  if (time._tag === "Duration") {
    if (env.origin._tag !== "Integration") reject({ _tag: "IntegrationOnly" });
    draft.insertEntry({
      id: command.id,
      taskId: task.id,
      day: time.day,
      startedAtMs: null,
      endedAtMs: null,
      durationMs: time.durationMs,
      source: "integration",
    });
  } else {
    const { startedAtMs, endedAtMs } = time;
    if (!(startedAtMs < endedAtMs && endedAtMs <= draft.now)) reject({ _tag: "InvalidInterval" });
    draft.checkNoOverlap(startedAtMs, endedAtMs, null);
    splitAtMidnights(startedAtMs, endedAtMs, env.zone).forEach((segment, i) => {
      draft.insertEntry({
        id: i === 0 ? command.id : `${command.id}:${i}`,
        taskId: task.id,
        day: segment.day,
        startedAtMs: segment.startedAtMs,
        endedAtMs: segment.endedAtMs,
        durationMs: segment.endedAtMs - segment.startedAtMs,
        source: env.origin._tag === "Integration" ? "integration" : "manual",
      });
    });
  }
  if (task.status === "ready") draft.setStatus(task.id, "started");
};

/**
 * A timer never runs past the first midnight after it started: every day
 * starts with nothing in progress. The app may notice the new day late (the
 * Mac slept, the window was hidden), so every command first books a running
 * segment that crossed a midnight up to that midnight and stops the timer
 * there, before it does anything else. Otherwise a pause, a switch or a finish
 * would book the whole night.
 *
 * Left to the command itself: a pause at an earlier time (the user or
 * Everhour says when work stopped), and a command that throws the running
 * segment away, which keeps none of it either way.
 */
const stopAtMidnight = (draft: Draft, command: Command) => {
  const running = draft.running();
  if (running === undefined || running.runningSinceMs === null) return;
  const midnight = nextMidnight(running.runningSinceMs, draft.env.zone);
  if (midnight > draft.now) return;
  const endsItEarlier =
    command._tag === "Pause" && command.taskId === running.id && command.atMs !== undefined && command.atMs < midnight;
  const throwsItAway =
    (command._tag === "DiscardRunningSegment" || command._tag === "DeleteTask") && command.taskId === running.id;
  if (endsItEarlier || throwsItAway) return;
  draft.pause(running.id, midnight, true);
};

/** Unfinished tasks reappear on every new day until they are done. */
const dayChange = (draft: Draft) => {
  const carried: Array<{ taskId: string; position: number }> = [];
  for (const task of draft.allTasks()) {
    // A booked task shows only on the days with time, so it is never carried.
    if (task.status === "done" || task.presence === "booked" || draft.row(task.id, draft.today) !== undefined) continue;
    const latest = draft
      .rowsOf(task.id)
      .filter((row) => row.day < draft.today)
      .at(-1);
    if (latest === undefined || latest.kind === "unplanned") continue;
    carried.push({ taskId: task.id, position: latest.position });
  }
  carried.sort((a, b) => a.position - b.position || a.taskId.localeCompare(b.taskId));
  for (const { taskId } of carried) {
    draft.insertRow({
      taskId,
      day: draft.today,
      kind: "carried",
      position: draft.appendPosition(draft.today, taskId),
      plannedMinutes: null,
      createdAtMs: draft.now,
    });
  }
};

/**
 * Everything `command` writes, in order, or why it is refused. Pure: the same
 * command, context and env always give the same result.
 */
export const decide = (command: Command, ctx: Context, env: Env): Result.Result<Change[], CommandRejected> => {
  const draft = new Draft(ctx, env);
  try {
    stopAtMidnight(draft, command);
    run(command, draft);
  } catch (error) {
    if (error instanceof Rejection) return Result.fail(new CommandRejected({ reason: error.reason }));
    throw error;
  }
  const violation = ownershipViolation(draft.changes, ctx.ownership, env.origin);
  if (violation !== undefined) return Result.fail(new CommandRejected({ reason: violation }));
  return Result.succeed(draft.changes);
};
