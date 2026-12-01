import { SqliteClient } from "@effect/sql-sqlite-wasm";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { ForeignKeys, namingTransforms } from "./Database";
import { DatabaseUnavailable } from "./errors";
import { MigrateGuarded } from "./openDatabase";
import { OpenFailedMessage } from "./workerProtocol";

const decodeOpenFailed = Schema.decodeUnknownOption(OpenFailedMessage);

/**
 * The browser database: SQLite in a dedicated worker, stored in the origin
 * private file system (OPFS). Row hooks are off: the command executor
 * invalidates the tables it touched once, after commit. A worker that cannot
 * open the files says so (db.worker.ts), and opening fails with
 * `DatabaseUnavailable` instead of waiting forever.
 */
const SqlLive = Layer.effectContext(
  Effect.gen(function* () {
    const failed = yield* Deferred.make<never, DatabaseUnavailable>();
    const worker = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" });
        worker.addEventListener("message", (event: MessageEvent<unknown>) => {
          const message = decodeOpenFailed(event.data);
          if (Option.isSome(message)) Deferred.doneUnsafe(failed, Exit.fail(new DatabaseUnavailable(message.value[1])));
        });
        return worker;
      }),
      (worker) => Effect.sync(() => worker.terminate()),
    );
    // The client waits for the worker's "ready" in an acquire, which cannot be
    // interrupted: it runs on its own fiber, and a failure report ends the wait
    // for it (the worker is terminated with this layer's scope).
    const opening = yield* Effect.forkDetach(
      SqliteClient.make({ worker: Effect.succeed(worker), installReactivityHooks: false, ...namingTransforms }),
    );
    const client = yield* Effect.raceFirst(Fiber.join(opening), Deferred.await(failed));
    return Context.make(SqliteClient.SqliteClient, client).pipe(Context.add(SqlClient.SqlClient, client));
  }),
  // As `SqliteClient.layer`: the client's own, unused with row hooks off.
).pipe(Layer.provide(Reactivity.layer));

/**
 * The opened, migrated database. Opening refuses data from a newer release
 * and saves the data before migrating it (`MigrateGuarded`), which needs
 * `AutomaticBackups` and the time zone.
 */
export const DatabaseLive = Layer.mergeAll(MigrateGuarded, ForeignKeys).pipe(Layer.provideMerge(SqlLive));
