import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ForeignKeys, namingTransforms } from "./Database";
import { migrations } from "./migrations";

/**
 * The browser database: SQLite in a dedicated worker, stored in the origin
 * private file system (OPFS). Writes report the changed tables to
 * `Reactivity`, which refreshes the queries that read them.
 */
const SqlLive = SqliteClient.layer({
  worker: Effect.acquireRelease(
    Effect.sync(
      () => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" }),
    ),
    (worker) => Effect.sync(() => worker.terminate()),
  ),
  installReactivityHooks: true,
  ...namingTransforms,
});

export const DatabaseLive = Layer.mergeAll(
  SqliteMigrator.layer({ loader: migrations }),
  ForeignKeys,
).pipe(Layer.provideMerge(SqlLive));
