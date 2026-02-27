import { createDatabase, type DatabaseAdapter } from "./database-adapter";
import type { CycleStat, CycleTimeEntry, Label, TimeEntry, Todo, TodoStatus } from "./types";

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

// Row types (snake_case from SQLite) → camelCase converters

interface TodoRow {
  id: string;
  title: string;
  description: string | null;
  status: TodoStatus;
  estimate_minutes: number | null;
  cycle_id: string | null;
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
  todo_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
}

interface TodoLabelRow {
  todo_id: string;
  label_id: string;
}

interface CycleStatRow {
  cycle_id: string;
  total_todos: number;
  completed_todos: number;
  in_progress_todos: number;
  total_estimate_minutes: number;
  total_tracked_seconds: number;
}

interface CycleTimeEntryRow {
  id: string;
  todo_id: string;
  todo_title: string;
  todo_status: TodoStatus;
  estimate_minutes: number | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
}

function todoFromRow(
  row: TodoRow,
  labels: { label: Label }[],
  timeEntries: TimeEntry[],
): Todo {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    estimateMinutes: row.estimate_minutes,
    cycleId: row.cycle_id,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    todoLabels: labels,
    timeEntries,
  };
}

function labelFromRow(row: LabelRow): Label {
  return { id: row.id, name: row.name, color: row.color };
}

function timeEntryFromRow(row: TimeEntryRow): TimeEntry {
  return {
    id: row.id,
    todoId: row.todo_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
  };
}

// Build a parameterised IN clause: ($1, $2, $3, ...)
// `offset` is the starting parameter index (1-based).
function inClause(count: number, offset: number): string {
  return (
    "(" +
    Array.from({ length: count }, (_, i) => `$${offset + i}`).join(", ") +
    ")"
  );
}

// ---------------------------------------------------------------------------
// db.todos
// ---------------------------------------------------------------------------

const todos = {
  /**
   * List todos with optional filters. Returns fully hydrated objects
   * (with todoLabels and timeEntries populated via batch IN queries).
   */
  async list(
    params?: { cycleId?: string; backlog?: boolean },
  ): Promise<Todo[]> {
    const d = await getDb();

    // Build the base query with optional filters
    let query = "SELECT * FROM todos";
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (params?.cycleId !== undefined) {
      conditions.push(`cycle_id = $${idx}`);
      values.push(params.cycleId);
      idx++;
    }

    if (params?.backlog === true) {
      conditions.push("status = 'backlog'");
    } else if (params?.backlog === false) {
      conditions.push("status != 'backlog'");
    }

    if (conditions.length > 0) {
      query += " WHERE " + conditions.join(" AND ");
    }

    query += " ORDER BY position ASC";

    const rows = await d.select<TodoRow[]>(query, values);

    if (rows.length === 0) return [];

    const todoIds = rows.map((r) => r.id);

    // Batch-fetch todo_labels + labels
    const tlQuery = `
      SELECT tl.todo_id, tl.label_id, l.id, l.name, l.color
      FROM todo_labels tl
      JOIN labels l ON l.id = tl.label_id
      WHERE tl.todo_id IN ${inClause(todoIds.length, 1)}
    `;
    const tlRows = await d.select<
      (TodoLabelRow & LabelRow)[]
    >(tlQuery, todoIds);

    // Group labels by todo_id
    const labelsByTodo = new Map<string, { label: Label }[]>();
    for (const row of tlRows) {
      const list = labelsByTodo.get(row.todo_id) ?? [];
      list.push({ label: labelFromRow(row) });
      labelsByTodo.set(row.todo_id, list);
    }

    // Batch-fetch time_entries
    const teQuery = `
      SELECT * FROM time_entries
      WHERE todo_id IN ${inClause(todoIds.length, 1)}
      ORDER BY started_at ASC
    `;
    const teRows = await d.select<TimeEntryRow[]>(teQuery, todoIds);

    // Group time entries by todo_id
    const entriesByTodo = new Map<string, TimeEntry[]>();
    for (const row of teRows) {
      const list = entriesByTodo.get(row.todo_id) ?? [];
      list.push(timeEntryFromRow(row));
      entriesByTodo.set(row.todo_id, list);
    }

    return rows.map((row) =>
      todoFromRow(
        row,
        labelsByTodo.get(row.id) ?? [],
        entriesByTodo.get(row.id) ?? [],
      ),
    );
  },

  /**
   * Create a new todo. Records the initial status transition.
   */
  async create(body: {
    title: string;
    description?: string;
    estimateMinutes?: number;
    cycleId?: string;
    position?: number;
  }): Promise<Todo> {
    const d = await getDb();
    const id = generateId();
    const now = nowISO();
    const status: TodoStatus = "backlog";
    const position = body.position ?? 0;

    await d.execute(
      `INSERT INTO todos (id, title, description, status, estimate_minutes, cycle_id, position, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        body.title,
        body.description ?? null,
        status,
        body.estimateMinutes ?? null,
        body.cycleId ?? null,
        position,
        now,
        now,
      ],
    );

    // Record the initial status transition
    await d.execute(
      `INSERT INTO status_transitions (id, todo_id, from_status, to_status, transitioned_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [generateId(), id, null, status, now],
    );

    return {
      id,
      title: body.title,
      description: body.description ?? null,
      status,
      estimateMinutes: body.estimateMinutes ?? null,
      cycleId: body.cycleId ?? null,
      position,
      createdAt: now,
      updatedAt: now,
      todoLabels: [],
      timeEntries: [],
    };
  },

  /**
   * Update scalar fields on a todo (not status — use `move` for that).
   */
  async update(
    id: string,
    body: Partial<
      Pick<Todo, "title" | "description" | "estimateMinutes" | "cycleId" | "position">
    >,
  ): Promise<void> {
    const d = await getDb();

    const fieldMap: Record<string, string> = {
      title: "title",
      description: "description",
      estimateMinutes: "estimate_minutes",
      cycleId: "cycle_id",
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
      `UPDATE todos SET ${setClauses.join(", ")} WHERE id = $${idx}`,
      values,
    );
  },

  /**
   * Move a todo to a new status (and optionally cycle/position).
   *
   * Business rules:
   *  - Moving TO in_progress: pause any other active task, start a timer
   *  - Moving OUT OF in_progress: stop the timer
   *  - Only one task can be in_progress at a time
   */
  async move(
    id: string,
    body: { status: TodoStatus; cycleId?: string | null; position?: number },
  ): Promise<void> {
    const d = await getDb();
    const now = nowISO();

    // Fetch current todo
    const [current] = await d.select<TodoRow[]>(
      "SELECT * FROM todos WHERE id = $1",
      [id],
    );
    if (!current) throw new Error(`Todo ${id} not found`);

    const oldStatus = current.status;
    const newStatus = body.status;

    // --- Moving TO in_progress: pause others, start timer ----
    if (newStatus === "in_progress") {
      // Find all currently in_progress todos (excluding this one in case it's
      // already in_progress, though that'd be a no-op status change)
      const activeTodos = await d.select<TodoRow[]>(
        "SELECT * FROM todos WHERE status = 'in_progress' AND id != $1",
        [id],
      );

      if (activeTodos.length > 0) {
        const activeIds = activeTodos.map((t) => t.id);

        // Close open time entries for all those todos
        for (const activeId of activeIds) {
          const openEntries = await d.select<TimeEntryRow[]>(
            "SELECT * FROM time_entries WHERE todo_id = $1 AND ended_at IS NULL",
            [activeId],
          );

          for (const entry of openEntries) {
            const started = new Date(entry.started_at).getTime();
            const ended = new Date(now).getTime();
            const durationSeconds = Math.round((ended - started) / 1000);

            await d.execute(
              `UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3`,
              [now, durationSeconds, entry.id],
            );
          }

          // Move them back to "todo"
          await d.execute(
            `UPDATE todos SET status = 'todo', updated_at = $1 WHERE id = $2`,
            [now, activeId],
          );

          // Record status transition for the paused todo
          await d.execute(
            `INSERT INTO status_transitions (id, todo_id, from_status, to_status, transitioned_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [generateId(), activeId, "in_progress", "todo", now],
          );
        }
      }

      // Start a new time entry for this todo (only if it wasn't already in_progress)
      if (oldStatus !== "in_progress") {
        await d.execute(
          `INSERT INTO time_entries (id, todo_id, started_at, ended_at, duration_seconds)
           VALUES ($1, $2, $3, $4, $5)`,
          [generateId(), id, now, null, null],
        );
      }
    }

    // --- Moving OUT OF in_progress: stop timer -----------------
    if (oldStatus === "in_progress" && newStatus !== "in_progress") {
      const openEntries = await d.select<TimeEntryRow[]>(
        "SELECT * FROM time_entries WHERE todo_id = $1 AND ended_at IS NULL",
        [id],
      );

      for (const entry of openEntries) {
        const started = new Date(entry.started_at).getTime();
        const ended = new Date(now).getTime();
        const durationSeconds = Math.round((ended - started) / 1000);

        await d.execute(
          `UPDATE time_entries SET ended_at = $1, duration_seconds = $2 WHERE id = $3`,
          [now, durationSeconds, entry.id],
        );
      }
    }

    // --- Record status transition if status changed ------------
    if (oldStatus !== newStatus) {
      await d.execute(
        `INSERT INTO status_transitions (id, todo_id, from_status, to_status, transitioned_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [generateId(), id, oldStatus, newStatus, now],
      );
    }

    // --- Update the todo itself --------------------------------
    const setClauses: string[] = [`status = $1`, `updated_at = $2`];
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
      `UPDATE todos SET ${setClauses.join(", ")} WHERE id = $${idx}`,
      values,
    );
  },

  /**
   * Delete a todo. Cascading foreign keys handle related rows.
   */
  async delete(id: string): Promise<void> {
    const d = await getDb();
    await d.execute("DELETE FROM todos WHERE id = $1", [id]);
  },

  /**
   * Add a label to a todo (idempotent).
   */
  async addLabel(todoId: string, labelId: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "INSERT OR IGNORE INTO todo_labels (todo_id, label_id) VALUES ($1, $2)",
      [todoId, labelId],
    );
  },

  /**
   * Remove a label from a todo.
   */
  async removeLabel(todoId: string, labelId: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "DELETE FROM todo_labels WHERE todo_id = $1 AND label_id = $2",
      [todoId, labelId],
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
   * Delete a label. Cascade removes todo_labels associations.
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
   * List time entries for a given todo.
   */
  async list(todoId: string): Promise<TimeEntry[]> {
    const d = await getDb();
    const rows = await d.select<TimeEntryRow[]>(
      "SELECT * FROM time_entries WHERE todo_id = $1 ORDER BY started_at ASC",
      [todoId],
    );
    return rows.map(timeEntryFromRow);
  },

  /**
   * Create a time entry for a todo.
   */
  async create(
    todoId: string,
    body: {
      startedAt: string;
      endedAt?: string;
      durationSeconds?: number;
    },
  ): Promise<TimeEntry> {
    const d = await getDb();
    const id = generateId();
    const endedAt = body.endedAt ?? null;
    const durationSeconds = body.durationSeconds ?? null;

    await d.execute(
      `INSERT INTO time_entries (id, todo_id, started_at, ended_at, duration_seconds)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, todoId, body.startedAt, endedAt, durationSeconds],
    );

    return {
      id,
      todoId,
      startedAt: body.startedAt,
      endedAt,
      durationSeconds,
    };
  },

  /**
   * Update fields on a time entry.
   */
  async update(
    todoId: string,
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

    values.push(todoId);
    values.push(id);

    await d.execute(
      `UPDATE time_entries SET ${setClauses.join(", ")} WHERE todo_id = $${idx} AND id = $${idx + 1}`,
      values,
    );
  },

  /**
   * Delete a time entry.
   */
  async delete(todoId: string, id: string): Promise<void> {
    const d = await getDb();
    await d.execute(
      "DELETE FROM time_entries WHERE todo_id = $1 AND id = $2",
      [todoId, id],
    );
  },
};

// ---------------------------------------------------------------------------
// db.stats
// ---------------------------------------------------------------------------

const stats = {
  /**
   * Aggregate stats per cycle: total todos, completed, estimate minutes,
   * tracked seconds. Optionally filter by cycle_id date range.
   */
  async cycles(
    params?: { from?: string; to?: string },
  ): Promise<CycleStat[]> {
    const d = await getDb();

    let query = `
      SELECT
        t.cycle_id,
        COUNT(*)                                                  AS total_todos,
        SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END)       AS completed_todos,
        SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_todos,
        COALESCE(SUM(t.estimate_minutes), 0)                      AS total_estimate_minutes,
        COALESCE(SUM(te.total_seconds), 0)                        AS total_tracked_seconds
      FROM todos t
      LEFT JOIN (
        SELECT todo_id, SUM(duration_seconds) AS total_seconds
        FROM time_entries
        WHERE duration_seconds IS NOT NULL
        GROUP BY todo_id
      ) te ON te.todo_id = t.id
      WHERE t.cycle_id IS NOT NULL
    `;

    const values: unknown[] = [];
    let idx = 1;

    if (params?.from !== undefined) {
      query += ` AND t.cycle_id >= $${idx}`;
      values.push(params.from);
      idx++;
    }

    if (params?.to !== undefined) {
      query += ` AND t.cycle_id <= $${idx}`;
      values.push(params.to);
      idx++;
    }

    query += " GROUP BY t.cycle_id ORDER BY t.cycle_id ASC";

    const rows = await d.select<CycleStatRow[]>(query, values);

    return rows.map((row) => ({
      cycleId: row.cycle_id,
      totalTodos: row.total_todos,
      completedTodos: row.completed_todos,
      inProgressTodos: row.in_progress_todos,
      totalEstimateMinutes: row.total_estimate_minutes,
      totalTrackedSeconds: row.total_tracked_seconds,
    }));
  },

  /**
   * Fetch time entries for a specific cycle, enriched with todo title and status.
   * Used by the Gantt-style hourly timeline in the expanded CycleRow.
   */
  async cycleTimeEntries(cycleId: string): Promise<CycleTimeEntry[]> {
    const d = await getDb();

    const rows = await d.select<CycleTimeEntryRow[]>(
      `SELECT
        te.id,
        te.todo_id,
        t.title AS todo_title,
        t.status AS todo_status,
        t.estimate_minutes,
        te.started_at,
        te.ended_at,
        te.duration_seconds
      FROM time_entries te
      JOIN todos t ON t.id = te.todo_id
      WHERE t.cycle_id = $1
      ORDER BY te.started_at ASC`,
      [cycleId],
    );

    return rows.map((row) => ({
      id: row.id,
      todoId: row.todo_id,
      todoTitle: row.todo_title,
      todoStatus: row.todo_status,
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
        te.todo_id,
        t.title AS todo_title,
        t.status AS todo_status,
        t.estimate_minutes,
        te.started_at,
        te.ended_at,
        te.duration_seconds
      FROM time_entries te
      JOIN todos t ON t.id = te.todo_id
      WHERE t.cycle_id IS NOT NULL
        AND t.cycle_id != $1
        AND t.cycle_id IN (
          SELECT DISTINCT t2.cycle_id
          FROM todos t2
          JOIN time_entries te2 ON te2.todo_id = t2.id
          WHERE t2.cycle_id IS NOT NULL AND t2.cycle_id != $2
          ORDER BY t2.cycle_id DESC
          LIMIT $3
        )
      ORDER BY te.started_at ASC`,
      [excludeCycleId, excludeCycleId, limit],
    );

    return rows.map((row) => ({
      id: row.id,
      todoId: row.todo_id,
      todoTitle: row.todo_title,
      todoStatus: row.todo_status,
      estimateMinutes: row.estimate_minutes,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationSeconds: row.duration_seconds,
    }));
  },
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const db = {
  todos,
  labels,
  timeEntries,
  stats,
};
