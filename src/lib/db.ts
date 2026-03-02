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
      `INSERT OR IGNORE INTO cycle_items (id, task_id, cycle_id, status, estimate_minutes, position, created_at, updated_at)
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
   * Business rules (same as old todos.move):
   *  - Moving TO in_progress: pause any other active item, start a timer
   *  - Moving OUT OF in_progress: stop the timer
   *  - Only one item can be in_progress at a time (globally)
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
   * For each past-cycle cycle_item that is not 'done':
   *  1. Delete orphaned open time entries
   *  2. Create a continuation cycle_item for today with remaining estimate
   *  3. Leave the original cycle_item untouched
   */
  async rollover(): Promise<void> {
    const d = await getDb();
    const today = format(startOfToday(), "yyyy-MM-dd");
    const now = nowISO();

    // 1. Delete stale open time entries for past-cycle non-done items
    await d.execute(
      `DELETE FROM time_entries
       WHERE ended_at IS NULL
         AND cycle_item_id IN (
           SELECT id FROM cycle_items
           WHERE cycle_id < $1
             AND status != 'done'
         )`,
      [today],
    );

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
// Public API
// ---------------------------------------------------------------------------

export const db = {
  tasks,
  cycleItems,
  labels,
  timeEntries,
  stats,
  cycles,
};


