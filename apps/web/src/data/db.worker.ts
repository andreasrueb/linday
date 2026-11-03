/// <reference lib="webworker" />
import { OpfsWorker } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";

// Opens the database in OPFS and serves queries from the main thread.
OpfsWorker.run({ port: self, dbName: "linday.sqlite" }).pipe(Effect.runFork);
