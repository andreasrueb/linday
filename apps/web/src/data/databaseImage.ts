import { SqliteClient } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";
import { DatabaseFileUnreadable, detailOf } from "./errors";

/**
 * Opening the bytes of a database file as a database that may change.
 *
 * Never write to a database brought in with `SqliteClient#import`: upstream,
 * `@effect/wa-sqlite` 0.1.2's `sqlite3.deserialize` (src/sqlite-api.js) calls
 * the wasm export of `sqlite3_deserialize` with six numbers, but the build has
 * no BigInt support, so the export takes eight: each `sqlite3_int64` size is
 * split into two 32-bit halves. The client's `import(data)` passes
 * `(length, length, FREEONCLOSE | RESIZEABLE)`, which SQLite receives as a
 * database of length × (2³² + 1) bytes in a buffer of 3, with no flags. Reads
 * stay inside the bytes (the header's page count bounds them), but a write
 * past the original length, as any migration that adds data makes, goes past
 * the end of the buffer into the module's heap: the copy reads as malformed,
 * and the heap that every in-memory database of the page shares is damaged,
 * so later databases fail to open ("Out of bounds memory access"). The same
 * size makes `export` of such a database fall back to the buffer itself.
 *
 * So imported bytes are only read: their schema and rows are copied by SQL
 * into a new in-memory database, which grows as SQLite expects.
 */

const HEADER = "SQLite format 3\u0000";

/**
 * Why `bytes` are not a whole SQLite database file in rollback-journal mode
 * (no SQLite header, or a header that does not match the bytes, as in a file
 * cut short), or `undefined` when they are. Every page SQLite may read is then
 * inside the bytes, so reading the imported copy cannot go past them.
 */
const imageProblem = (bytes: Uint8Array): DatabaseFileUnreadable | undefined => {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 16)) !== HEADER) {
    return new DatabaseFileUnreadable({ reason: "NotSqlite", detail: "no SQLite header" });
  }
  const damaged = (detail: string) => new DatabaseFileUnreadable({ reason: "Damaged", detail });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPageSize = view.getUint16(16);
  const pageSize = rawPageSize === 1 ? 65_536 : rawPageSize;
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0) return damaged(`page size ${rawPageSize}`);
  if (bytes[18] !== 1 || bytes[19] !== 1) return damaged("not in rollback-journal mode");
  const pages = view.getUint32(28);
  // The page count in the header is valid only when written with the change counter.
  if (view.getUint32(92) !== view.getUint32(24)) return damaged("no valid page count");
  if (pages === 0 || pages * pageSize !== bytes.length)
    return damaged(`${pages} pages of ${pageSize} bytes in ${bytes.length} bytes`);
  return undefined;
};

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** SQLite's default limit for parameters in one statement is 32766; stay well below it. */
const PARAMETERS_PER_STATEMENT = 999;

interface OpenImageOptions {
  /** The new database's client options, such as name transforms. */
  readonly config: SqliteClient.SqliteClientMemoryConfig;
  /** Tables created without their rows, so the copy never holds them, not even in free pages. */
  readonly withoutRowsOf?: ReadonlyArray<string>;
}

/**
 * A new in-memory database holding what the database file `bytes` holds:
 * every table with its rows (rowids of tables without an INTEGER PRIMARY KEY
 * are not kept), then its indexes, views and triggers, the AUTOINCREMENT
 * counters and `user_version`. The bytes are checked first and read through
 * an import that is never written to (see above).
 */
const damaged = (cause: unknown) => new DatabaseFileUnreadable({ reason: "Damaged", detail: detailOf(cause) });

export const openImage = Effect.fn("databaseImage.open")(
  function* (bytes: Uint8Array, options: OpenImageOptions) {
    const problem = imageProblem(bytes);
    if (problem !== undefined) return yield* problem;

    const target = yield* SqliteClient.makeMemory(options.config);
    const skipRows = new Set(options.withoutRowsOf ?? []);
    yield* Effect.scoped(
      Effect.gen(function* () {
        const source = yield* SqliteClient.makeMemory({});
        yield* source.import(bytes.slice());
        const [check] = yield* source.unsafe<{ quick_check: string }>("PRAGMA quick_check(1)");
        if (check?.quick_check !== "ok") return yield* damaged(check?.quick_check ?? "no answer to quick_check");

        const objects = yield* source.unsafe<{ type: string; name: string; sql: string }>(
          "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND substr(name, 1, 7) <> 'sqlite_' ORDER BY rowid",
        );
        const tables = objects.filter((object) => object.type === "table");
        const hasSequence =
          (yield* source.unsafe("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")).length > 0;
        const [version] = yield* source.unsafe<{ user_version: number }>("PRAGMA user_version");

        yield* target.withTransaction(
          Effect.gen(function* () {
            for (const table of tables) yield* target.unsafe(table.sql).raw;
            for (const table of tables) {
              if (skipRows.has(table.name)) continue;
              const columns = (yield* source.unsafe<{ name: string }>("SELECT name FROM pragma_table_info(?)", [table.name])).map(
                (column) => quote(column.name),
              );
              const rows = yield* source.unsafe(`SELECT ${columns.join(", ")} FROM ${quote(table.name)}`).values;
              const perStatement = Math.max(1, Math.floor(PARAMETERS_PER_STATEMENT / columns.length));
              const placeholders = `(${columns.map(() => "?").join(", ")})`;
              for (let start = 0; start < rows.length; start += perStatement) {
                const chunk = rows.slice(start, start + perStatement);
                yield* target.unsafe(
                  `INSERT INTO ${quote(table.name)} (${columns.join(", ")}) VALUES ${chunk.map(() => placeholders).join(", ")}`,
                  chunk.flat(),
                ).raw;
              }
            }
            if (hasSequence) {
              const counters = yield* source.unsafe("SELECT name, seq FROM sqlite_sequence").values;
              yield* target.unsafe("DELETE FROM sqlite_sequence").raw;
              for (const counter of counters)
                yield* target.unsafe("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", counter).raw;
            }
            for (const object of objects) if (object.type !== "table") yield* target.unsafe(object.sql).raw;
            yield* target.unsafe(`PRAGMA user_version = ${Math.trunc(version?.user_version ?? 0)}`).raw;
          }),
        );
      }),
    );
    return target;
  },
  Effect.catchTag("SqlError", (error) => Effect.fail(damaged(error))),
);
