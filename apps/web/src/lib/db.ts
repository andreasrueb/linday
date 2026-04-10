import { format, startOfToday } from "date-fns";
import { createDatabase, type DatabaseAdapter } from "./database-adapter";
import type {
  CycleItem,
  CycleItemStatus,
  CycleStat,
  CycleTimeEntry,
  Label,
  Task,
  TaskStatus,
  TimeEntry,
} from "./types";

// ---------------------------------------------------------------------------
// Singleton connection
// ---------------------------------------------------------------------------

let instance: DatabaseAdapter | null = null;

async function getDb(): Promise<DatabaseAdapter> {
  if (!instance) {
    instance = await createDatabase();
    await instance.execute("PRAGMA foreign_keys = ON");
  }
  return instance;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateId(): string {
  return crypto.randomUUID();
}

function nowISO(): string {
  return new Date().toISOString();
}

function inClause(count: number, offset: number): string {
  return (
    "(" +
    Array.from({ length: count }, (_, i) => `$${offset + i}`).join(", ") +
    ")"
  );
}

// ---------------------------------------------------------------------------
// Row types (snake_case from SQLite)
// ---------------------------------------------------------------------------

interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  estimate_minutes: number | null;
  position: number;
  created_at: string;
  updated_at: string;
}

interface CycleItemRow {
  id: string;
  task_id: string;
  cycle_id: string;
  status: CycleItemStatus;
  estimate_minutes: number | null;
  position: number;
  created_at: string;
  updated_at: string;
}

interface LabelRow {
  id: string;
  name: string;
  color: string;
}

interface TimeEntryRow {
  id: string;
  cycle_item_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
}

interface TaskLabelRow {
  task_id: string;
  label_id: string;
}

interface CycleStatRow {
  cycle_id: string;
  total_items: number;
  completed_items: number;
  in_progress_items: number;
  todo_items: number;
  total_estimate_minutes: number;
  completed_estimate_minutes: number;
  total_tracked_seconds: number;
}

interface CycleTimeEntryRow {
  id: string;
  cycle_item_id: string;
  task_title: string;
  cycle_item_status: CycleItemStatus;
  estimate_minutes: number | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
}

// ---------------------------------------------------------------------------
// Admin types
// ---------------------------------------------------------------------------

export interface AdminSnapshotV1 {
  version: 1;
  exportedAt: string;
  tasks: Record<string, unknown>[];
  labels: Record<string, unknown>[];
  taskLabels: Record<string, unknown>[];
  cycleItems: Record<string, unknown>[];
  timeEntries: Record<string, unknown>[];
  statusTransitions: Record<string, unknown>[];
}

export interface ImportResult {
  dryRun: boolean;
  errors: string[];
  deletedCounts: Record<string, number>;
  insertedCounts: Record<string, number>;
}

export interface CleanupFinding {
  type: "duplicate_labels" | "empty_tasks" | "invalid_time_entries" | "orphaned_cycle_items";
  description: string;
  count: number;
  ids: string[];
}

export interface CleanupResult {
  dryRun: boolean;
  applied: string[];
  deletedCounts: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Converters
// ---------------------------------------------------------------------------

function labelFromRow(row: LabelRow): Label {
  return { id: row.id, name: row.name, color: row.color };
}

function timeEntryFromRow(row: TimeEntryRow): TimeEntry {
  return {
    id: row.id,
    cycleItemId: row.cycle_item_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
  };
}

/** Derive a task's overall status from its cycle_items. */
function deriveTaskStatus(cycleItems: { status: CycleItemStatus }[]): TaskStatus {
  if (cycleItems.length === 0) return "backlog";
  // Check latest cycle_item (last in the array, sorted by cycle_id)
  const latest = cycleItems[cycleItems.length - 1]!;
  if (latest.status === "done") return "done";
  if (cycleItems.some((ci) => ci.status === "in_progress")) return "in_progress";
  return "planned";
}

function taskFromRow(row: TaskRow, labels: Label[], status: TaskStatus): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    estimateMinutes: row.estimate_minutes,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status,
    labels,
  };
}

function cycleItemFromRow(
  row: CycleItemRow,
  task: Task,
  timeEntries: TimeEntry[],
): CycleItem {
  return {
    id: row.id,
    taskId: row.task_id,
    cycleId: row.cycle_id,
    status: row.status,
    estimateMinutes: row.estimate_minutes,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    task,
    timeEntries,
  };
}

// ---------------------------------------------------------------------------
// db.tasks
// ---------------------------------------------------------------------------

const tasks = {
  /**
   * List tasks. Optionally filter to backlog-only (tasks with no cycle_items).
   * Returns tasks with derived status and labels.
   */
  async list(params?: { backlog?: boolean }): Promise<Task[]> {
    const d = await getDb();

    let query: string;
    const values: unknown[] = [];

    if (params?.backlog) {
      // Tasks with no cycle_items at all
      query = `
        SELECT t.* FROM tasks t
        WHERE NOT EXISTS (SELECT 1 FROM cycle_items ci WHERE ci.task_id = t.id)
        ORDER BY t.position ASC
      `;
    } else {
      query = "SELECT * FROM tasks ORDER BY position ASC";
    }

    const rows = await d.select<TaskRow[]>(query, values);
    if (rows.length === 0) return [];

    const taskIds = rows.map((r) => r.id);

    // Batch-fetch labels
    const tlQuery = `
      SELECT tl.task_id, l.id, l.name, l.color
      FROM task_labels tl
      JOIN labels l ON l.id = tl.label_id
      WHERE tl.task_id IN ${inClause(taskIds.length, 1)}
    `;
    const tlRows = await d.select<(TaskLabelRow & LabelRow)[]>(tlQuery, taskIds);

    const labelsByTask = new Map<string, Label[]>();
    for (const row of tlRows) {
      const list = labelsByTask.get(row.task_id) ?? [];
      list.push(labelFromRow(row));
      labelsByTask.set(row.task_id, list);
    }

    // Batch-fetch cycle_items for status derivation
    const ciQuery = `
      SELECT task_id, status FROM cycle_items
      WHERE task_id IN ${inClause(taskIds.length, 1)}
      ORDER BY cycle_id ASC
    `;
    const ciRows = await d.select<{ task_id: string; status: CycleItemStatus }[]>(
      ciQuery,
      taskIds,
    );

    const ciByTask = new Map<string, { status: CycleItemStatus }[]>();
    for (const row of ciRows) {
      const list = ciByTask.get(row.task_id) ?? [];
      list.push({ status: row.status });
      ciByTask.set(row.task_id, list);
    }

    return rows.map((row) =>
      taskFromRow(
        row,
        labelsByTask.get(row.id) ?? [],
        deriveTaskStatus(ciByTask.get(row.id) ?? []),
      ),
    );
  },

  /**
   * Get a single task by ID with labels and derived status.
   */
  async get(id: string): Promise<Task | null> {
    const d = await getDb();
    const [row] = await d.select<TaskRow[]>(
      "SELECT * FROM tasks WHERE id = $1",
      [id],
    );
    if (!row) return null;

    const labelRows = await d.select<LabelRow[]>(
      `SELECT l.* FROM labels l
       JOIN task_labels tl ON tl.label_id = l.id
       WHERE tl.task_id = $1`,
      [id],
    );

    const ciRows = await d.select<{ status: CycleItemStatus }[]>(
      "SELECT status FROM cycle_items WHERE task_id = $1 ORDER BY cycle_id ASC",
      [id],
    );

    return taskFromRow(
      row,
      labelRows.map(labelFromRow),
      deriveTaskStatus(ciRows),
    );
  },

  /**
   * Create a new task (goes to backlog — no cycle_item created).
   */
  async create(body: {
    title: string;
    description?: string;
    estimateMinutes?: number;
    position?: number;
  }): Promise<Task> {
    const d = await getDb();
    const id = generateId();
    const now = nowISO();
    const position = body.position ?? 0;

    await d.execute(
      `INSERT INTO tasks (id, title, description, estimate_minutes, position, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        body.title,
        body.description ?? null,
        body.estimateMinutes ?? null,
        position,
        now,
        now,
      ],
    );

    return {
      id,
      title: body.title,
      description: body.description ?? null,
      estimateMinutes: body.estimateMinutes ?? null,
      position,
      createdAt: now,
      updatedAt: now,
      status: "backlog",
      labels: [],
    };
  },

  /**
   * Update scalar fields on a task (title, description, estimate, position).
   */
  async update(
    id: string,
    body: Partial<Pick<Task, "title" | "description" | "estimateMinutes" | "position">>,
  ): Promise<void> {
    const d = await getDb();

    const fieldMap: Record<string, string> = {
      title: "title",
      description: "description",
      estimateMinutes: "estimate_minutes",
      position: "position",
    };

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const [key, col] of Object.entries(fieldMap)) {
      if (key in body) {
        setClauses.push(`${col} = $${idx}`);
        values.push((body as Record<string, unknown>)[key] ?? null);
        idx++;
      }
    }

    if (setClauses.length === 0) return;

    setClauses.push(`updated_at = $${idx}`);
    values.push(nowISO());
    idx++;

    values.push(id);

    await d.execute(
      `UPDATE tasks SET ${setClauses.join(", ")} WHERE id = $${idx}`,
      values,
    );
  },

  /**
   * Delete a task. Cascading FKs handle cycle_items, time_entries, etc.
   */
  async delete(id: string): Promise<void> {
    const d = await getDb();
    await d.execute("DELETE FROM tasks WHERE id = $1", [id]);
  },

  /**
   * Add a label to a task (idempotent).
   */
  async addLabel(taskId: string, labelId: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES ($1, $2)",
      [taskId, labelId],
    );
  },

  /**
   * Remove a label from a task.
   */
  async removeLabel(taskId: string, labelId: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "DELETE FROM task_labels WHERE task_id = $1 AND label_id = $2",
      [taskId, labelId],
    );
  },
};

// ---------------------------------------------------------------------------
// db.cycleItems
// ---------------------------------------------------------------------------

const cycleItems = {
  /**
   * List cycle_items for a given cycle date. Returns fully hydrated objects
   * with parent task and time entries.
   */
  async list(cycleId: string): Promise<CycleItem[]> {
    const d = await getDb();

    const rows = await d.select<CycleItemRow[]>(
      "SELECT * FROM cycle_items WHERE cycle_id = $1 ORDER BY position ASC",
      [cycleId],
    );

    if (rows.length === 0) return [];

    const ciIds = rows.map((r) => r.id);
    const taskIds = [...new Set(rows.map((r) => r.task_id))];

    // Batch-fetch tasks
    const taskRows = await d.select<TaskRow[]>(
      `SELECT * FROM tasks WHERE id IN ${inClause(taskIds.length, 1)}`,
      taskIds,
    );

    // Batch-fetch labels for those tasks
    const tlQuery = `
      SELECT tl.task_id, l.id, l.name, l.color
      FROM task_labels tl
      JOIN labels l ON l.id = tl.label_id
      WHERE tl.task_id IN ${inClause(taskIds.length, 1)}
    `;
    const tlRows = await d.select<(TaskLabelRow & LabelRow)[]>(tlQuery, taskIds);

    const labelsByTask = new Map<string, Label[]>();
    for (const row of tlRows) {
      const list = labelsByTask.get(row.task_id) ?? [];
      list.push(labelFromRow(row));
      labelsByTask.set(row.task_id, list);
    }

    // Batch-fetch all cycle_items per task for status derivation
    const allCiQuery = `
      SELECT task_id, status FROM cycle_items
      WHERE task_id IN ${inClause(taskIds.length, 1)}
      ORDER BY cycle_id ASC
    `;
    const allCiRows = await d.select<{ task_id: string; status: CycleItemStatus }[]>(
      allCiQuery,
      taskIds,
    );

    const ciByTask = new Map<string, { status: CycleItemStatus }[]>();
    for (const row of allCiRows) {
      const list = ciByTask.get(row.task_id) ?? [];
      list.push({ status: row.status });
      ciByTask.set(row.task_id, list);
    }

    // Build task map
    const taskMap = new Map<string, Task>();
    for (const row of taskRows) {
      taskMap.set(
        row.id,
        taskFromRow(
          row,
          labelsByTask.get(row.id) ?? [],
          deriveTaskStatus(ciByTask.get(row.id) ?? []),
        ),
      );
    }

    // Batch-fetch time entries
    const teQuery = `
      SELECT * FROM time_entries
      WHERE cycle_item_id IN ${inClause(ciIds.length, 1)}
      ORDER BY started_at ASC
    `;
    const teRows = await d.select<TimeEntryRow[]>(teQuery, ciIds);

    const entriesByCi = new Map<string, TimeEntry[]>();
    for (const row of teRows) {
      const list = entriesByCi.get(row.cycle_item_id) ?? [];
      list.push(timeEntryFromRow(row));
      entriesByCi.set(row.cycle_item_id, list);
    }

    return rows.map((row) =>
      cycleItemFromRow(
        row,
        taskMap.get(row.task_id)!,
        entriesByCi.get(row.id) ?? [],
      ),
    );
  },

  /**
   * List all cycle_items for a given task, across all cycles.
   * Returns fully hydrated objects with parent task and time entries,
   * ordered by cycle date descending (newest first).
   */
  async listForTask(taskId: string): Promise<CycleItem[]> {
    const d = await getDb();

    const rows = await d.select<CycleItemRow[]>(
      "SELECT * FROM cycle_items WHERE task_id = $1 ORDER BY cycle_id DESC",
      [taskId],
    );

    if (rows.length === 0) return [];

    const ciIds = rows.map((r) => r.id);

    // Fetch the parent task
    const taskRow = (
      await d.select<TaskRow[]>("SELECT * FROM tasks WHERE id = $1", [taskId])
    )[0];
    if (!taskRow) return [];

    const labelRows = await d.select<(TaskLabelRow & LabelRow)[]>(
      `SELECT tl.task_id, l.id, l.name, l.color
       FROM task_labels tl
       JOIN labels l ON l.id = tl.label_id
       WHERE tl.task_id = $1`,
      [taskId],
    );

    const labels = labelRows.map(labelFromRow);

    // Derive task status from all cycle_items
    const task = taskFromRow(
      taskRow,
      labels,
      deriveTaskStatus(rows.map((r) => ({ status: r.status as CycleItemStatus }))),
    );

    // Batch-fetch time entries
    const teQuery = `
      SELECT * FROM time_entries
      WHERE cycle_item_id IN ${inClause(ciIds.length, 1)}
      ORDER BY started_at ASC
    `;
    const teRows = await d.select<TimeEntryRow[]>(teQuery, ciIds);

    const entriesByCi = new Map<string, TimeEntry[]>();
    for (const row of teRows) {
      const list = entriesByCi.get(row.cycle_item_id) ?? [];
      list.push(timeEntryFromRow(row));
      entriesByCi.set(row.cycle_item_id, list);
    }

    return rows.map((row) =>
      cycleItemFromRow(row, task, entriesByCi.get(row.id) ?? []),
    );
  },

  /**
   * Assign a task to a cycle. Creates a new cycle_item.
   * If the task already has a cycle_item for that date, this is a no-op.
   */
  async assign(
    taskId: string,
    cycleId: string,
    opts?: { estimateMinutes?: number; position?: number },
  ): Promise<string> {
    const d = await getDb();

    // Return existing cycle_item if already assigned
    const [existing] = await d.select<{ id: string }[]>(
      "SELECT id FROM cycle_items WHERE task_id = $1 AND cycle_id = $2",
      [taskId, cycleId],
    );
    if (existing) return existing.id;

    const id = generateId();
    const now = nowISO();
    const position = opts?.position ?? 0;

    // Use the task's overall estimate if none provided
    let estimate = opts?.estimateMinutes;
    if (estimate === undefined) {
      const [task] = await d.select<TaskRow[]>(
        "SELECT estimate_minutes FROM tasks WHERE id = $1",
        [taskId],
      );
      estimate = task?.estimate_minutes ?? undefined;
    }

    await d.execute(
      `INSERT INTO cycle_items (id, task_id, cycle_id, status, estimate_minutes, position, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, taskId, cycleId, "todo", estimate ?? null, position, now, now],
    );

    // Record initial status transition
    await d.execute(
      `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [generateId(), id, null, "todo", now],
    );

    return id;
  },

  /**
   * Remove a task from a cycle. Deletes the cycle_item (cascades time_entries).
   */
  async unassign(taskId: string, cycleId: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "DELETE FROM cycle_items WHERE task_id = $1 AND cycle_id = $2",
      [taskId, cycleId],
    );
  },

  /**
   * Move a cycle_item to a new status (and optionally position/cycle).
   *
   * Business rules:
   *  - Moving TO in_progress: pause any other active item, start a timer
   *  - Moving OUT OF in_progress: stop the timer
   *  - Only one item can be in_progress at a time (globally)
   *  - Moving to done: mark all past incomplete cycle_items for the same task
   *    as done. If the current item is a continuation with no tracked time,
   *    collapse it (delete) so completion lives on the original day.
   *    Also remove future continuations with no tracked time.
   */
  async move(
    id: string,
    body: { status: CycleItemStatus; cycleId?: string; position?: number },
  ): Promise<void> {
    const d = await getDb();
    const now = nowISO();

    const [current] = await d.select<CycleItemRow[]>(
      "SELECT * FROM cycle_items WHERE id = $1",
      [id],
    );
    if (!current) throw new Error(`CycleItem ${id} not found`);

    const oldStatus = current.status;
    const newStatus = body.status;

    // --- Moving TO in_progress: pause others, start timer ----
    if (newStatus === "in_progress") {
      const activeItems = await d.select<CycleItemRow[]>(
        "SELECT * FROM cycle_items WHERE status = 'in_progress' AND id != $1",
        [id],
      );

      if (activeItems.length > 0) {
        const activeIds = activeItems.map((ci) => ci.id);

        for (const activeId of activeIds) {
          const openEntries = await d.select<TimeEntryRow[]>(
            "SELECT * FROM time_entries WHERE cycle_item_id = $1 AND ended_at IS NULL",
            [activeId],
          );

          for (const entry of openEntries) {
            const started = new Date(entry.started_at).getTime();
            const ended = new Date(now).getTime();
            const durationSeconds = Math.round((ended - started) / 1000);

            await d.execute(
              "UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3",
              [now, durationSeconds, entry.id],
            );
          }

          await d.execute(
            "UPDATE cycle_items SET status = 'todo', updated_at = $1 WHERE id = $2",
            [now, activeId],
          );

          await d.execute(
            `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [generateId(), activeId, "in_progress", "todo", now],
          );
        }
      }

      if (oldStatus !== "in_progress") {
        await d.execute(
          `INSERT INTO time_entries (id, cycle_item_id, started_at, ended_at, duration_seconds)
           VALUES ($1, $2, $3, $4, $5)`,
          [generateId(), id, now, null, null],
        );
      }
    }

    // --- Moving OUT OF in_progress: stop timer -----------------
    if (oldStatus === "in_progress" && newStatus !== "in_progress") {
      const openEntries = await d.select<TimeEntryRow[]>(
        "SELECT * FROM time_entries WHERE cycle_item_id = $1 AND ended_at IS NULL",
        [id],
      );

      for (const entry of openEntries) {
        const started = new Date(entry.started_at).getTime();
        const ended = new Date(now).getTime();
        const durationSeconds = Math.round((ended - started) / 1000);

        await d.execute(
          "UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3",
          [now, durationSeconds, entry.id],
        );
      }
    }

    // --- Moving to "done": complete past cycle items, collapse continuation ---
    if (newStatus === "done") {
      const pastIncomplete = await d.select<CycleItemRow[]>(
        `SELECT * FROM cycle_items
         WHERE task_id = $1 AND id != $2 AND cycle_id < $3 AND status != 'done'`,
        [current.task_id, id, current.cycle_id],
      );

      for (const pastItem of pastIncomplete) {
        // Close any open time entries on the past item
        const pastOpenEntries = await d.select<TimeEntryRow[]>(
          "SELECT * FROM time_entries WHERE cycle_item_id = $1 AND ended_at IS NULL",
          [pastItem.id],
        );
        for (const entry of pastOpenEntries) {
          const started = new Date(entry.started_at).getTime();
          const ended = new Date(now).getTime();
          const durationSeconds = Math.round((ended - started) / 1000);
          await d.execute(
            "UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3",
            [now, durationSeconds, entry.id],
          );
        }

        // Mark past item as done
        await d.execute(
          "UPDATE cycle_items SET status = 'done', updated_at = $1 WHERE id = $2",
          [now, pastItem.id],
        );
        await d.execute(
          `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [generateId(), pastItem.id, pastItem.status, "done", now],
        );
      }

      // If this is a continuation with no tracked time, collapse it back
      if (pastIncomplete.length > 0) {
        const [teCount] = await d.select<{ cnt: number }[]>(
          `SELECT COUNT(*) AS cnt FROM time_entries
           WHERE cycle_item_id = $1 AND duration_seconds IS NOT NULL AND duration_seconds > 0`,
          [id],
        );
        if ((teCount?.cnt ?? 0) === 0) {
          // Delete the continuation — past items are now marked done
          await d.execute("DELETE FROM cycle_items WHERE id = $1", [id]);
          return;
        }
      }

      // Clean up future continuations with no tracked time (now unnecessary)
      const futureContinuations = await d.select<{ id: string }[]>(
        `SELECT ci.id FROM cycle_items ci
         WHERE ci.task_id = $1 AND ci.id != $2 AND ci.cycle_id > $3 AND ci.status != 'done'
           AND NOT EXISTS (
             SELECT 1 FROM time_entries te
             WHERE te.cycle_item_id = ci.id AND te.duration_seconds IS NOT NULL AND te.duration_seconds > 0
           )`,
        [current.task_id, id, current.cycle_id],
      );
      for (const fc of futureContinuations) {
        await d.execute("DELETE FROM cycle_items WHERE id = $1", [fc.id]);
      }
    }

    // --- Record status transition if changed -------------------
    if (oldStatus !== newStatus) {
      await d.execute(
        `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [generateId(), id, oldStatus, newStatus, now],
      );
    }

    // --- Update the cycle_item itself --------------------------
    const setClauses: string[] = ["status = $1", "updated_at = $2"];
    const values: unknown[] = [newStatus, now];
    let idx = 3;

    if (body.cycleId !== undefined) {
      setClauses.push(`cycle_id = $${idx}`);
      values.push(body.cycleId);
      idx++;
    }

    if (body.position !== undefined) {
      setClauses.push(`position = $${idx}`);
      values.push(body.position);
      idx++;
    }

    values.push(id);

    await d.execute(
      `UPDATE cycle_items SET ${setClauses.join(", ")} WHERE id = $${idx}`,
      values,
    );
  },
};

// ---------------------------------------------------------------------------
// db.labels
// ---------------------------------------------------------------------------

const labels = {
  /**
   * List all labels.
   */
  async list(): Promise<Label[]> {
    const d = await getDb();
    const rows = await d.select<LabelRow[]>(
      "SELECT * FROM labels ORDER BY name ASC",
    );
    return rows.map(labelFromRow);
  },

  /**
   * Create a new label.
   */
  async create(body: { name: string; color: string }): Promise<Label> {
    const d = await getDb();
    const id = generateId();
    await d.execute(
      "INSERT INTO labels (id, name, color) VALUES ($1, $2, $3)",
      [id, body.name, body.color],
    );
    return { id, name: body.name, color: body.color };
  },

  /**
   * Update a label's name and/or color.
   */
  async update(
    id: string,
    body: Partial<Pick<Label, "name" | "color">>,
  ): Promise<void> {
    const d = await getDb();

    const fieldMap: Record<string, string> = {
      name: "name",
      color: "color",
    };

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const [key, col] of Object.entries(fieldMap)) {
      if (key in body) {
        setClauses.push(`${col} = $${idx}`);
        values.push((body as Record<string, unknown>)[key]);
        idx++;
      }
    }

    if (setClauses.length === 0) return;

    values.push(id);

    await d.execute(
      `UPDATE labels SET ${setClauses.join(", ")} WHERE id = $${idx}`,
      values,
    );
  },

  /**
   * Delete a label. Cascade removes task_labels associations.
   */
  async delete(id: string): Promise<void> {
    const d = await getDb();
    await d.execute("DELETE FROM labels WHERE id = $1", [id]);
  },
};

// ---------------------------------------------------------------------------
// db.timeEntries
// ---------------------------------------------------------------------------

const timeEntries = {
  /**
   * List time entries for a given cycle_item.
   */
  async list(cycleItemId: string): Promise<TimeEntry[]> {
    const d = await getDb();
    const rows = await d.select<TimeEntryRow[]>(
      "SELECT * FROM time_entries WHERE cycle_item_id = $1 ORDER BY started_at ASC",
      [cycleItemId],
    );
    return rows.map(timeEntryFromRow);
  },

  /**
   * Create a time entry for a cycle_item.
   */
  async create(
    cycleItemId: string,
    body: { startedAt: string; endedAt?: string; durationSeconds?: number },
  ): Promise<TimeEntry> {
    const d = await getDb();
    const id = generateId();
    await d.execute(
      `INSERT INTO time_entries (id, cycle_item_id, started_at, ended_at, duration_seconds)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, cycleItemId, body.startedAt, body.endedAt ?? null, body.durationSeconds ?? null],
    );
    return {
      id,
      cycleItemId,
      startedAt: body.startedAt,
      endedAt: body.endedAt ?? null,
      durationSeconds: body.durationSeconds ?? null,
    };
  },

  /**
   * Update fields on a time entry.
   */
  async update(
    cycleItemId: string,
    id: string,
    body: Partial<Pick<TimeEntry, "startedAt" | "endedAt" | "durationSeconds">>,
  ): Promise<void> {
    const d = await getDb();
    const fieldMap: Record<string, string> = {
      startedAt: "started_at",
      endedAt: "ended_at",
      durationSeconds: "duration_seconds",
    };

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const [key, col] of Object.entries(fieldMap)) {
      if (key in body) {
        setClauses.push(`${col} = $${idx}`);
        values.push((body as Record<string, unknown>)[key] ?? null);
        idx++;
      }
    }

    if (setClauses.length === 0) return;
    values.push(cycleItemId);
    values.push(id);

    await d.execute(
      `UPDATE time_entries SET ${setClauses.join(", ")} WHERE cycle_item_id = $${idx} AND id = $${idx + 1}`,
      values,
    );
  },

  /**
   * Delete a time entry.
   */
  async delete(cycleItemId: string, id: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "DELETE FROM time_entries WHERE cycle_item_id = $1 AND id = $2",
      [cycleItemId, id],
    );
  },
};

// ---------------------------------------------------------------------------
// db.stats
// ---------------------------------------------------------------------------

const stats = {
  /**
   * Aggregate stats per cycle: total items, completed, estimate minutes,
   * tracked seconds. Optionally filter by cycle_id date range.
   */
  async cycles(params?: { from?: string; to?: string }): Promise<CycleStat[]> {
    const d = await getDb();

    let query = `
      SELECT
        ci.cycle_id,
        COUNT(*)                                                       AS total_items,
        SUM(CASE WHEN ci.status = 'done' THEN 1 ELSE 0 END)           AS completed_items,
        SUM(CASE WHEN ci.status = 'in_progress' THEN 1 ELSE 0 END)    AS in_progress_items,
        SUM(CASE WHEN ci.status = 'todo' THEN 1 ELSE 0 END)           AS todo_items,
        COALESCE(SUM(COALESCE(ci.estimate_minutes, t.estimate_minutes)), 0) AS total_estimate_minutes,
        COALESCE(SUM(CASE WHEN ci.status = 'done' THEN COALESCE(ci.estimate_minutes, t.estimate_minutes) ELSE 0 END), 0) AS completed_estimate_minutes,
        COALESCE(SUM(te.total_seconds), 0)                             AS total_tracked_seconds
      FROM cycle_items ci
      JOIN tasks t ON t.id = ci.task_id
      LEFT JOIN (
        SELECT cycle_item_id, SUM(duration_seconds) AS total_seconds
        FROM time_entries
        WHERE duration_seconds IS NOT NULL
        GROUP BY cycle_item_id
      ) te ON te.cycle_item_id = ci.id
      WHERE 1=1
    `;

    const values: unknown[] = [];
    let idx = 1;

    if (params?.from !== undefined) {
      query += ` AND ci.cycle_id >= $${idx}`;
      values.push(params.from);
      idx++;
    }

    if (params?.to !== undefined) {
      query += ` AND ci.cycle_id <= $${idx}`;
      values.push(params.to);
      idx++;
    }

    query += " GROUP BY ci.cycle_id ORDER BY ci.cycle_id ASC";

    const rows = await d.select<CycleStatRow[]>(query, values);

    return rows.map((row) => ({
      cycleId: row.cycle_id,
      totalItems: row.total_items,
      completedItems: row.completed_items,
      inProgressItems: row.in_progress_items,
      todoItems: row.todo_items,
      totalEstimateMinutes: row.total_estimate_minutes,
      completedEstimateMinutes: row.completed_estimate_minutes,
      totalTrackedSeconds: row.total_tracked_seconds,
    }));
  },

  /**
   * Fetch time entries for a specific cycle, enriched with task title and status.
   * Used by the Gantt-style hourly timeline in the expanded CycleRow.
   */
  async cycleTimeEntries(cycleId: string): Promise<CycleTimeEntry[]> {
    const d = await getDb();
    const rows = await d.select<CycleTimeEntryRow[]>(
      `SELECT
        te.id,
        te.cycle_item_id,
        t.title AS task_title,
        ci.status AS cycle_item_status,
        COALESCE(ci.estimate_minutes, t.estimate_minutes) AS estimate_minutes,
        te.started_at,
        te.ended_at,
        te.duration_seconds
      FROM time_entries te
      JOIN cycle_items ci ON ci.id = te.cycle_item_id
      JOIN tasks t ON t.id = ci.task_id
      WHERE ci.cycle_id = $1
      ORDER BY te.started_at ASC`,
      [cycleId],
    );

    return rows.map((row) => ({
      id: row.id,
      cycleItemId: row.cycle_item_id,
      taskTitle: row.task_title,
      cycleItemStatus: row.cycle_item_status,
      estimateMinutes: row.estimate_minutes,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationSeconds: row.duration_seconds,
    }));
  },

  /**
   * Fetch time entries from the last N cycles that have time entry data,
   * excluding a given cycle. Used to compute the 7-day average work curve.
   */
  async recentCycleTimeEntries(
    excludeCycleId: string,
    limit: number = 7,
  ): Promise<CycleTimeEntry[]> {
    const d = await getDb();
    const rows = await d.select<CycleTimeEntryRow[]>(
      `SELECT
        te.id,
        te.cycle_item_id,
        t.title AS task_title,
        ci.status AS cycle_item_status,
        COALESCE(ci.estimate_minutes, t.estimate_minutes) AS estimate_minutes,
        te.started_at,
        te.ended_at,
        te.duration_seconds
      FROM time_entries te
      JOIN cycle_items ci ON ci.id = te.cycle_item_id
      JOIN tasks t ON t.id = ci.task_id
      WHERE ci.cycle_id != $1
        AND ci.cycle_id IN (
          SELECT DISTINCT ci2.cycle_id
          FROM cycle_items ci2
          JOIN time_entries te2 ON te2.cycle_item_id = ci2.id
          WHERE ci2.cycle_id != $2
          ORDER BY ci2.cycle_id DESC
          LIMIT $3
        )
      ORDER BY te.started_at ASC`,
      [excludeCycleId, excludeCycleId, limit],
    );

    return rows.map((row) => ({
      id: row.id,
      cycleItemId: row.cycle_item_id,
      taskTitle: row.task_title,
      cycleItemStatus: row.cycle_item_status,
      estimateMinutes: row.estimate_minutes,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationSeconds: row.duration_seconds,
    }));
  },
};

// ---------------------------------------------------------------------------
// db.cycles
// ---------------------------------------------------------------------------

const cycles = {
  /**
   * Create continuations for unfinished cycle_items from past cycles.
   *
   * For each task's latest past-cycle cycle_item that is not 'done':
   *  1. Close open time entries (cap at end of cycle day)
   *  2. Create a continuation cycle_item for today with remaining estimate
   *  3. Leave the original cycle_item untouched
   */
  async rollover(): Promise<void> {
    const d = await getDb();
    const today = format(startOfToday(), "yyyy-MM-dd");
    const now = nowISO();

    // 1. Close stale open time entries for past-cycle non-done items.
    //    Cap at end of the cycle day to preserve tracked time.
    const staleOpenEntries = await d.select<
      (TimeEntryRow & { cycle_id: string })[]
    >(
      `SELECT te.*, ci.cycle_id FROM time_entries te
       JOIN cycle_items ci ON ci.id = te.cycle_item_id
       WHERE te.ended_at IS NULL
         AND ci.cycle_id < $1
         AND ci.status != 'done'`,
      [today],
    );

    for (const entry of staleOpenEntries) {
      const endOfCycleDay = new Date(entry.cycle_id + "T23:59:59");
      const endTime = endOfCycleDay.toISOString();
      const started = new Date(entry.started_at).getTime();
      const ended = endOfCycleDay.getTime();
      const durationSeconds = Math.max(0, Math.round((ended - started) / 1000));

      await d.execute(
        "UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3",
        [endTime, durationSeconds, entry.id],
      );
    }

    // 2. Find all past-cycle items that need continuation
    const staleItems = await d.select<
      (CycleItemRow & { task_estimate: number | null; total_tracked: number })[]
    >(
      `SELECT ci.*,
              t.estimate_minutes AS task_estimate,
              COALESCE(
                (SELECT SUM(te.duration_seconds)
                 FROM time_entries te
                 JOIN cycle_items ci2 ON ci2.id = te.cycle_item_id
                 WHERE ci2.task_id = ci.task_id
                   AND te.duration_seconds IS NOT NULL),
                0
              ) AS total_tracked
       FROM cycle_items ci
       JOIN tasks t ON t.id = ci.task_id
       WHERE ci.cycle_id < $1
         AND ci.status != 'done'
         -- Skip if a continuation already exists for today
         AND NOT EXISTS (
           SELECT 1 FROM cycle_items ci3
           WHERE ci3.task_id = ci.task_id AND ci3.cycle_id = $2
         )
         -- Only the latest past cycle_item per task (avoid duplicate continuations)
         AND ci.cycle_id = (
           SELECT MAX(ci4.cycle_id) FROM cycle_items ci4
           WHERE ci4.task_id = ci.task_id AND ci4.cycle_id < $1 AND ci4.status != 'done'
         )`,
      [today, today],
    );

    // 3. Create continuations for today
    for (const item of staleItems) {
      let remainingEstimate: number | null = null;

      if (item.task_estimate !== null) {
        const trackedMinutes = Math.floor(item.total_tracked / 60);
        const raw = item.task_estimate - trackedMinutes;
        // Round up to nearest 15min, minimum 15min
        remainingEstimate = Math.max(15, Math.ceil(raw / 15) * 15);
      }

      const newId = generateId();

      await d.execute(
        `INSERT INTO cycle_items (id, task_id, cycle_id, status, estimate_minutes, position, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [newId, item.task_id, today, "todo", remainingEstimate, item.position, now, now],
      );

      await d.execute(
        `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [generateId(), newId, null, "todo", now],
      );
    }
  },
};

// ---------------------------------------------------------------------------
// db.admin
// ---------------------------------------------------------------------------

const admin = {
  /**
   * Export a full snapshot of all tables as a JSON-serializable object.
   */
  async exportSnapshot(): Promise<AdminSnapshotV1> {
    const d = await getDb();
    const taskRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM tasks ORDER BY created_at ASC, id ASC",
    );
    const labelRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM labels ORDER BY name ASC, id ASC",
    );
    const taskLabelRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM task_labels ORDER BY task_id ASC, label_id ASC",
    );
    const cycleItemRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM cycle_items ORDER BY created_at ASC, id ASC",
    );
    const timeEntryRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM time_entries ORDER BY started_at ASC, id ASC",
    );
    const statusTransitionRows = await d.select<Record<string, unknown>[]>(
      "SELECT * FROM status_transitions ORDER BY transitioned_at ASC, id ASC",
    );

    return {
      version: 1,
      exportedAt: nowISO(),
      tasks: taskRows,
      labels: labelRows,
      taskLabels: taskLabelRows,
      cycleItems: cycleItemRows,
      timeEntries: timeEntryRows,
      statusTransitions: statusTransitionRows,
    };
  },

  /**
   * Trigger a browser download of the snapshot as JSON.
   */
  async downloadSnapshot(): Promise<void> {
    const snapshot = await admin.exportSnapshot();
    const json = JSON.stringify(snapshot, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linday-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  /**
   * Validate that an unknown input is a valid AdminSnapshotV1.
   */
  validateSnapshot(input: unknown): {
    valid: boolean;
    errors: string[];
    snapshot: AdminSnapshotV1 | null;
  } {
    const errors: string[] = [];

    if (typeof input !== "object" || input === null) {
      return { valid: false, errors: ["Input is not an object"], snapshot: null };
    }

    const obj = input as Record<string, unknown>;

    if (obj.version !== 1) {
      errors.push(`Unsupported version: ${String(obj.version)}. Expected 1.`);
    }

    const requiredArrays = [
      "tasks",
      "labels",
      "taskLabels",
      "cycleItems",
      "timeEntries",
      "statusTransitions",
    ] as const;

    for (const key of requiredArrays) {
      if (!Array.isArray(obj[key])) {
        errors.push(`Missing or invalid field: "${key}" must be an array.`);
      }
    }

    if (errors.length > 0) {
      return { valid: false, errors, snapshot: null };
    }

    // Validate required fields on each entity
    const taskRows = obj.tasks as Record<string, unknown>[];
    for (let i = 0; i < taskRows.length; i++) {
      const row = taskRows[i]!;
      if (!row.id) errors.push(`tasks[${i}]: missing "id"`);
      if (!row.title && row.title !== "") errors.push(`tasks[${i}]: missing "title"`);
    }

    const labelRows = obj.labels as Record<string, unknown>[];
    for (let i = 0; i < labelRows.length; i++) {
      const row = labelRows[i]!;
      if (!row.id) errors.push(`labels[${i}]: missing "id"`);
      if (!row.name) errors.push(`labels[${i}]: missing "name"`);
    }

    const cycleItemRows = obj.cycleItems as Record<string, unknown>[];
    for (let i = 0; i < cycleItemRows.length; i++) {
      const row = cycleItemRows[i]!;
      if (!row.id) errors.push(`cycleItems[${i}]: missing "id"`);
      if (!row.task_id) errors.push(`cycleItems[${i}]: missing "task_id"`);
      if (!row.cycle_id) errors.push(`cycleItems[${i}]: missing "cycle_id"`);
    }

    if (errors.length > 0) {
      return { valid: false, errors, snapshot: null };
    }

    return { valid: true, errors: [], snapshot: obj as unknown as AdminSnapshotV1 };
  },

  /**
   * Import a snapshot. In replace mode, deletes all existing data first.
   * Supports dry-run to preview impact without writing.
   */
  async importSnapshot(
    snapshot: AdminSnapshotV1,
    opts: { mode: "replace"; dryRun: boolean },
  ): Promise<ImportResult> {
    const d = await getDb();
    const errors: string[] = [];
    const deletedCounts: Record<string, number> = {};
    const insertedCounts: Record<string, number> = {};

    // Count existing rows
    const tables = [
      "status_transitions",
      "time_entries",
      "task_labels",
      "cycle_items",
      "tasks",
      "labels",
    ];

    for (const table of tables) {
      const [row] = await d.select<{ cnt: number }[]>(
        `SELECT COUNT(*) AS cnt FROM ${table}`,
      );
      deletedCounts[table] = row?.cnt ?? 0;
    }

    // Count incoming rows
    insertedCounts.labels = snapshot.labels.length;
    insertedCounts.tasks = snapshot.tasks.length;
    insertedCounts.task_labels = snapshot.taskLabels.length;
    insertedCounts.cycle_items = snapshot.cycleItems.length;
    insertedCounts.time_entries = snapshot.timeEntries.length;
    insertedCounts.status_transitions = snapshot.statusTransitions.length;

    if (opts.dryRun) {
      return { dryRun: true, errors, deletedCounts, insertedCounts };
    }

    // Delete in FK-safe order
    for (const table of tables) {
      await d.execute(`DELETE FROM ${table}`);
    }

    // Insert labels
    for (const row of snapshot.labels) {
      await d.execute(
        "INSERT INTO labels (id, name, color) VALUES ($1, $2, $3)",
        [row.id, row.name, row.color],
      );
    }

    // Insert tasks
    for (const row of snapshot.tasks) {
      await d.execute(
        `INSERT INTO tasks (id, title, description, estimate_minutes, position, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          row.id,
          row.title,
          row.description ?? null,
          row.estimate_minutes ?? null,
          row.position ?? 0,
          row.created_at,
          row.updated_at,
        ],
      );
    }

    // Insert task_labels
    for (const row of snapshot.taskLabels) {
      await d.execute(
        "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES ($1, $2)",
        [row.task_id, row.label_id],
      );
    }

    // Insert cycle_items
    for (const row of snapshot.cycleItems) {
      await d.execute(
        `INSERT INTO cycle_items (id, task_id, cycle_id, status, estimate_minutes, position, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          row.id,
          row.task_id,
          row.cycle_id,
          row.status ?? "todo",
          row.estimate_minutes ?? null,
          row.position ?? 0,
          row.created_at,
          row.updated_at,
        ],
      );
    }

    // Insert time_entries
    for (const row of snapshot.timeEntries) {
      await d.execute(
        `INSERT INTO time_entries (id, cycle_item_id, started_at, ended_at, duration_seconds)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          row.id,
          row.cycle_item_id,
          row.started_at,
          row.ended_at ?? null,
          row.duration_seconds ?? null,
        ],
      );
    }

    // Insert status_transitions
    for (const row of snapshot.statusTransitions) {
      await d.execute(
        `INSERT INTO status_transitions (id, cycle_item_id, from_status, to_status, transitioned_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          row.id,
          row.cycle_item_id,
          row.from_status ?? null,
          row.to_status,
          row.transitioned_at,
        ],
      );
    }

    return { dryRun: false, errors, deletedCounts, insertedCounts };
  },

  /**
   * Analyze the database for cleanup opportunities.
   */
  async analyzeCleanup(): Promise<CleanupFinding[]> {
    const d = await getDb();
    const findings: CleanupFinding[] = [];

    // 1. Duplicate labels by normalized name
    const dupLabelRows = await d.select<{
      normalized: string;
      ids: string;
      cnt: number;
    }[]>(
      `SELECT LOWER(TRIM(name)) AS normalized, GROUP_CONCAT(id) AS ids, COUNT(*) AS cnt
       FROM labels
       GROUP BY LOWER(TRIM(name))
       HAVING COUNT(*) > 1`,
    );
    for (const row of dupLabelRows) {
      const ids = row.ids.split(",");
      findings.push({
        type: "duplicate_labels",
        description: `Label "${row.normalized}" has ${row.cnt} duplicates`,
        count: row.cnt,
        ids,
      });
    }

    // 2. Empty tasks (blank/whitespace title)
    const emptyTaskRows = await d.select<{ id: string }[]>(
      "SELECT id FROM tasks WHERE TRIM(title) = ''",
    );
    if (emptyTaskRows.length > 0) {
      findings.push({
        type: "empty_tasks",
        description: `${emptyTaskRows.length} task(s) with empty title`,
        count: emptyTaskRows.length,
        ids: emptyTaskRows.map((r) => r.id),
      });
    }

    // 3. Invalid time entries (non-positive duration)
    const invalidTeRows = await d.select<{ id: string }[]>(
      "SELECT id FROM time_entries WHERE duration_seconds IS NOT NULL AND duration_seconds <= 0",
    );
    if (invalidTeRows.length > 0) {
      findings.push({
        type: "invalid_time_entries",
        description: `${invalidTeRows.length} time entry(ies) with zero or negative duration`,
        count: invalidTeRows.length,
        ids: invalidTeRows.map((r) => r.id),
      });
    }

    // 4. Orphaned cycle items (task_id not in tasks)
    const orphanedCiRows = await d.select<{ id: string }[]>(
      `SELECT ci.id FROM cycle_items ci
       WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = ci.task_id)`,
    );
    if (orphanedCiRows.length > 0) {
      findings.push({
        type: "orphaned_cycle_items",
        description: `${orphanedCiRows.length} cycle item(s) referencing non-existent tasks`,
        count: orphanedCiRows.length,
        ids: orphanedCiRows.map((r) => r.id),
      });
    }

    return findings;
  },

  /**
   * Apply cleanup actions. Supports dry-run to preview impact.
   */
  async applyCleanup(
    types: CleanupFinding["type"][],
    opts: { dryRun: boolean },
  ): Promise<CleanupResult> {
    const findings = await admin.analyzeCleanup();
    const applied: string[] = [];
    const deletedCounts: Record<string, number> = {};

    for (const type of types) {
      const finding = findings.find((f) => f.type === type);
      if (!finding || finding.ids.length === 0) continue;

      if (!opts.dryRun) {
        const d = await getDb();

        switch (type) {
          case "duplicate_labels": {
            // Keep the first ID, delete the rest
            const idsToDelete = finding.ids.slice(1);
            for (const id of idsToDelete) {
              await d.execute("DELETE FROM labels WHERE id = $1", [id]);
            }
            deletedCounts.labels = (deletedCounts.labels ?? 0) + idsToDelete.length;
            break;
          }
          case "empty_tasks": {
            for (const id of finding.ids) {
              await d.execute("DELETE FROM tasks WHERE id = $1", [id]);
            }
            deletedCounts.tasks = (deletedCounts.tasks ?? 0) + finding.ids.length;
            break;
          }
          case "invalid_time_entries": {
            for (const id of finding.ids) {
              await d.execute("DELETE FROM time_entries WHERE id = $1", [id]);
            }
            deletedCounts.time_entries =
              (deletedCounts.time_entries ?? 0) + finding.ids.length;
            break;
          }
          case "orphaned_cycle_items": {
            for (const id of finding.ids) {
              await d.execute("DELETE FROM cycle_items WHERE id = $1", [id]);
            }
            deletedCounts.cycle_items =
              (deletedCounts.cycle_items ?? 0) + finding.ids.length;
            break;
          }
        }
      } else {
        // Dry run: report what would be deleted
        switch (type) {
          case "duplicate_labels":
            deletedCounts.labels =
              (deletedCounts.labels ?? 0) + finding.ids.slice(1).length;
            break;
          case "empty_tasks":
            deletedCounts.tasks =
              (deletedCounts.tasks ?? 0) + finding.ids.length;
            break;
          case "invalid_time_entries":
            deletedCounts.time_entries =
              (deletedCounts.time_entries ?? 0) + finding.ids.length;
            break;
          case "orphaned_cycle_items":
            deletedCounts.cycle_items =
              (deletedCounts.cycle_items ?? 0) + finding.ids.length;
            break;
        }
      }
      applied.push(type);
    }

    return { dryRun: opts.dryRun, applied, deletedCounts };
  },

  /**
   * Delete all data from all tables (nuclear reset).
   */
  async resetAllData(): Promise<void> {
    const d = await getDb();
    const tables = [
      "status_transitions",
      "time_entries",
      "task_labels",
      "cycle_items",
      "tasks",
      "labels",
    ];
    for (const table of tables) {
      await d.execute(`DELETE FROM ${table}`);
    }
  },

  /**
   * List all rows from a table. Table name is validated against an allowlist.
   */
  async listTable(table: string): Promise<Record<string, unknown>[]> {
    const allowedTables = [
      "tasks",
      "labels",
      "task_labels",
      "cycle_items",
      "time_entries",
      "status_transitions",
    ];
    if (!allowedTables.includes(table)) {
      throw new Error(`Table "${table}" is not allowed`);
    }
    const d = await getDb();
    return d.select<Record<string, unknown>[]>(`SELECT * FROM ${table}`);
  },

  /**
   * Delete specific rows by ID from a table.
   */
  async deleteRows(table: string, ids: string[]): Promise<number> {
    const allowedTables = [
      "tasks",
      "labels",
      "task_labels",
      "cycle_items",
      "time_entries",
      "status_transitions",
    ];
    if (!allowedTables.includes(table)) {
      throw new Error(`Table "${table}" is not allowed`);
    }
    if (ids.length === 0) return 0;
    const d = await getDb();
    let deleted = 0;
    // task_labels uses composite PK, so skip for now (only delete by single id)
    if (table === "task_labels") {
      throw new Error("Deleting task_labels by ID is not supported. Delete the task or label instead.");
    }
    for (const id of ids) {
      const result = await d.execute(`DELETE FROM ${table} WHERE id = $1`, [id]);
      deleted += result.rowsAffected;
    }
    return deleted;
  },
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const db = {
  tasks,
  cycleItems,
  labels,
  timeEntries,
  stats,
  cycles,
  admin,
};


