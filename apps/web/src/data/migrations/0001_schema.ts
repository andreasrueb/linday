import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The initial schema. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      estimate_minutes INTEGER,
      position REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
  yield* sql`
    CREATE TABLE labels (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL
    )`;
  yield* sql`
    CREATE TABLE task_labels (
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, label_id)
    )`;
  yield* sql`
    CREATE TABLE cycle_items (
      id TEXT PRIMARY KEY NOT NULL,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      cycle_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
      estimate_minutes INTEGER,
      position REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (task_id, cycle_id)
    )`;
  yield* sql`
    CREATE TABLE time_entries (
      id TEXT PRIMARY KEY NOT NULL,
      cycle_item_id TEXT NOT NULL REFERENCES cycle_items(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER
    )`;
  yield* sql`
    CREATE TABLE status_transitions (
      id TEXT PRIMARY KEY NOT NULL,
      cycle_item_id TEXT NOT NULL REFERENCES cycle_items(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      transitioned_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX cycle_items_cycle ON cycle_items (cycle_id)`;
  yield* sql`CREATE INDEX time_entries_item ON time_entries (cycle_item_id)`;
});
