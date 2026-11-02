/**
 * Web-first offline database adapter.
 */

import type { BindParams } from "sql.js";
import { DEFAULT_CAPABILITIES } from "@linday/shared";
import sqlWasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";

export interface DatabaseAdapter {
  select<T>(sql: string, params?: unknown[]): Promise<T>;
  execute(sql: string, params?: unknown[]): Promise<{ rowsAffected: number }>;
}

// ---------------------------------------------------------------------------
// IndexedDB persistence helpers (for browser/sql.js mode)
// ---------------------------------------------------------------------------

const IDB_DB_NAME = "linday";
const IDB_STORE_NAME = "database";
const IDB_KEY = "main";

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(IDB_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveToIndexedDB(data: Uint8Array): Promise<void> {
  const idb = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE_NAME, "readwrite");
    tx.objectStore(IDB_STORE_NAME).put(data, IDB_KEY);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error);
    };
  });
}

async function loadFromIndexedDB(): Promise<Uint8Array | null> {
  const idb = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE_NAME, "readonly");
    const request = tx.objectStore(IDB_STORE_NAME).get(IDB_KEY);
    request.onsuccess = () => {
      idb.close();
      resolve(request.result ?? null);
    };
    request.onerror = () => {
      idb.close();
      reject(request.error);
    };
  });
}

// ---------------------------------------------------------------------------
// Placeholder conversion: $1, $2, $3 ... -> ?, ?, ? ...
// ---------------------------------------------------------------------------

function convertPlaceholders(sql: string): string {
  return sql.replace(/\$\d+/g, "?");
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export async function createDatabase(): Promise<DatabaseAdapter> {
  return createBrowserAdapter();
}

// ---------------------------------------------------------------------------
// Browser adapter — sql.js with IndexedDB persistence
// ---------------------------------------------------------------------------

async function createBrowserAdapter(): Promise<DatabaseAdapter> {
  if (DEFAULT_CAPABILITIES.syncMode !== "local_only") {
    throw new Error("Remote sync mode is not implemented for the web runtime yet.");
  }

  const initSqlJs = (await import("sql.js")).default;

  const SQL = await initSqlJs({
    locateFile: () => sqlWasmUrl,
  });

  // Try loading a previously persisted database
  const savedData = await loadFromIndexedDB();
  const db = savedData ? new SQL.Database(savedData) : new SQL.Database();

  // Run migrations. Check if migration 0002 has already been applied by
  // looking for the 'tasks' table. If it exists, we skip both migrations
  // (the schema is already up to date). If not, we run migration 0001
  // (creates old schema) then migration 0002 (migrates to new schema).
  const checkStmt = db.prepare(
    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tasks'",
  );
  checkStmt.step();
  const alreadyMigrated = (checkStmt.get()[0] as number) > 0;
  checkStmt.free();

  if (!alreadyMigrated) {
    // Fresh database: run migration 0001 (creates old schema with todos table),
    // then migration 0002 (migrates to tasks + cycle_items and drops todos)
    const migration1Sql = (
      await import("../../migrations/0001_create_tables.sql?raw")
    ).default;
    db.exec(migration1Sql);

    const migration2Sql = (
      await import("../../migrations/0002_tasks_and_cycle_items.sql?raw")
    ).default;
    db.exec(migration2Sql);
  }
  // If already migrated, all tables exist with the correct schema — nothing to do.

  // Enable foreign keys
  db.run("PRAGMA foreign_keys = ON");

  // Persist after initial setup
  await saveToIndexedDB(db.export());

  return {
    async select<T>(sql: string, params?: unknown[]): Promise<T> {
      const converted = convertPlaceholders(sql);
      // Always use prepared statements — db.exec() returns minified
      // property names (e.g. "lc" instead of "columns") which breaks
      // column mapping. stmt.getAsObject() works reliably.
      const stmt = db.prepare(converted);
      if (params && params.length > 0) {
        stmt.bind(params as BindParams);
      }
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as Record<string, unknown>);
      }
      stmt.free();
      return rows as unknown as T;
    },

    async execute(
      sql: string,
      params?: unknown[],
    ): Promise<{ rowsAffected: number }> {
      const converted = convertPlaceholders(sql);
      if (params && params.length > 0) {
        // Use prepared statement for parameterized queries
        const stmt = db.prepare(converted);
        stmt.bind(params as BindParams);
        stmt.step();
        stmt.free();
      } else {
        db.run(converted);
      }
      const rowsAffected = db.getRowsModified();

      // Persist to IndexedDB after each mutation
      await saveToIndexedDB(db.export());

      return { rowsAffected };
    },
  };
}
