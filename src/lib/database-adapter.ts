/**
 * Database adapter that works in both Tauri (native SQLite) and browser (sql.js WASM).
 *
 * Usage: const db = await createDatabase();
 * Then:  db.select<Row[]>(sql, params) and db.execute(sql, params)
 */

import type { BindParams, SqlJsStatic } from "sql.js";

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
  // Check for Tauri environment
  if (
    typeof window !== "undefined" &&
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  ) {
    return createTauriAdapter();
  }
  return createBrowserAdapter();
}

// ---------------------------------------------------------------------------
// Tauri adapter — delegates directly to @tauri-apps/plugin-sql
// ---------------------------------------------------------------------------

async function createTauriAdapter(): Promise<DatabaseAdapter> {
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const db = await Database.load("sqlite:linday.db");

  return {
    select<T>(sql: string, params?: unknown[]): Promise<T> {
      return db.select<T>(sql, params);
    },
    async execute(
      sql: string,
      params?: unknown[],
    ): Promise<{ rowsAffected: number }> {
      const result = await db.execute(sql, params);
      return { rowsAffected: result.rowsAffected };
    },
  };
}

// ---------------------------------------------------------------------------
// Browser adapter — sql.js with IndexedDB persistence
// ---------------------------------------------------------------------------

async function createBrowserAdapter(): Promise<DatabaseAdapter> {
  const initSqlJs = (await import("sql.js")).default;

  const SQL = await initSqlJs({
    locateFile: () => "https://sql.js.org/dist/sql-wasm.wasm",
  });

  // Try loading a previously persisted database
  const savedData = await loadFromIndexedDB();
  const db = savedData ? new SQL.Database(savedData) : new SQL.Database();

  // Run migrations (idempotent thanks to IF NOT EXISTS)
  const migrationSql = (
    await import("../../migrations/0001_create_tables.sql?raw")
  ).default;
  db.run(migrationSql);

  // Enable foreign keys
  db.run("PRAGMA foreign_keys = ON");

  // Persist after initial setup
  await saveToIndexedDB(db.export());

  return {
    async select<T>(sql: string, params?: unknown[]): Promise<T> {
      const converted = convertPlaceholders(sql);
      const results = db.exec(converted, params as BindParams);

      if (results.length === 0) {
        return [] as unknown as T;
      }

      // Convert [{columns, values}] into array of row objects
      const first = results[0]!;
      const { columns, values } = first;
      const rows = values.map((row: unknown[]) => {
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < columns.length; i++) {
          obj[columns[i]!] = row[i];
        }
        return obj;
      });

      return rows as unknown as T;
    },

    async execute(
      sql: string,
      params?: unknown[],
    ): Promise<{ rowsAffected: number }> {
      const converted = convertPlaceholders(sql);
      db.run(converted, params as BindParams);
      const rowsAffected = db.getRowsModified();

      // Persist to IndexedDB after each mutation
      await saveToIndexedDB(db.export());

      return { rowsAffected };
    },
  };
}
