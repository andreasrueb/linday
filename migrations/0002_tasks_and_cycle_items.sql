-- ==========================================================
-- Migration 0002: Split todos into tasks + cycle_items
-- ==========================================================
-- NOTE: Idempotency is handled by the database adapter (browser/Tauri).
-- This migration is only executed if the old 'todos' table exists.

-- 1. Create new tables
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    estimate_minutes INTEGER,
    position REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cycle_items (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    cycle_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'todo',
    estimate_minutes INTEGER,
    position REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(task_id, cycle_id)
);

CREATE TABLE IF NOT EXISTS task_labels (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
);

-- 2. Migrate data from todos -> tasks + cycle_items
INSERT OR IGNORE INTO tasks (id, title, description, estimate_minutes, position, created_at, updated_at)
SELECT id, title, description, estimate_minutes, position, created_at, updated_at
FROM todos;

INSERT OR IGNORE INTO cycle_items (id, task_id, cycle_id, status, estimate_minutes, position, created_at, updated_at)
SELECT id, id, cycle_id, status, estimate_minutes, position, created_at, updated_at
FROM todos
WHERE cycle_id IS NOT NULL AND status != 'backlog';

-- 3. Migrate labels: todo_labels -> task_labels
INSERT OR IGNORE INTO task_labels (task_id, label_id)
SELECT todo_id, label_id FROM todo_labels;

-- 4. Migrate time_entries to reference cycle_items
CREATE TABLE IF NOT EXISTS time_entries_new (
    id TEXT PRIMARY KEY NOT NULL,
    cycle_item_id TEXT NOT NULL REFERENCES cycle_items(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_seconds INTEGER
);

INSERT INTO time_entries_new (id, cycle_item_id, started_at, ended_at, duration_seconds)
SELECT te.id, te.todo_id, te.started_at, te.ended_at, te.duration_seconds
FROM time_entries te
WHERE te.todo_id IN (SELECT id FROM cycle_items);

DROP TABLE IF EXISTS time_entries;
ALTER TABLE time_entries_new RENAME TO time_entries;

-- 5. Migrate status_transitions to reference cycle_items
CREATE TABLE IF NOT EXISTS status_transitions_new (
    id TEXT PRIMARY KEY NOT NULL,
    cycle_item_id TEXT NOT NULL REFERENCES cycle_items(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    transitioned_at TEXT NOT NULL
);

INSERT INTO status_transitions_new (id, cycle_item_id, from_status, to_status, transitioned_at)
SELECT st.id, st.todo_id, st.from_status, st.to_status, st.transitioned_at
FROM status_transitions st
WHERE st.todo_id IN (SELECT id FROM cycle_items);

DROP TABLE IF EXISTS status_transitions;
ALTER TABLE status_transitions_new RENAME TO status_transitions;

-- 6. Drop old tables
DROP TABLE IF EXISTS todo_labels;
DROP TABLE IF EXISTS todos;
