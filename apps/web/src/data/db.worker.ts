/// <reference lib="webworker" />
import { OpfsWorker } from "@effect/sql-sqlite-wasm";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { OPEN_FAILED } from "./workerProtocol";

// Opens the database in OPFS and serves queries from the main thread. When it
// cannot open (another tab or window holds the files, no OPFS), it says why
// instead of never answering (`DatabaseLive` waits for this or "ready").
OpfsWorker.run({ port: self, dbName: "linday.sqlite" }).pipe(
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      const error = Cause.squash(cause);
      const name = error instanceof Error ? error.name : "Error";
      const message = error instanceof Error ? error.message : String(error);
      self.postMessage([OPEN_FAILED, { name, message }]);
    }),
  ),
  Effect.runFork,
);
