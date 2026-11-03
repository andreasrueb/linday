import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ForeignKeys, namingTransforms } from "./Database";
import { migrations } from "./migrations";

/**
 * The browser database: SQLite in a dedicated worker, stored in the origin
 * private file system (OPFS). Row hooks are off: the command executor
 * invalidates the tables it touched once, after commit.
 */
const SqlLive = SqliteClient.layer({
  worker: Effect.acquireRelease(
    Effect.sync(() => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" })),
    (worker) => Effect.sync(() => worker.terminate()),
  ),
  installReactivityHooks: false,
  ...namingTransforms,
});

export const DatabaseLive = Layer.mergeAll(SqliteMigrator.layer({ loader: migrations }), ForeignKeys).pipe(
  Layer.provideMerge(SqlLive),
);
