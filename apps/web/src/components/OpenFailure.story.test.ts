import { test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { OpenFailure, OpenFailureMessage, ReadNewestBackup, UpdateWithoutCopy } from "./OpenFailure";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("story: a confirm with the wrong word starts no update without a copy", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(OpenFailure, { kind: "backup", reason: "", inDesktop: true });
      s.expectExact(ReadNewestBackup).resolve(ReadNewestBackup, OpenFailureMessage.CompletedReadBackups({ newestDay: null }));
      // The button is disabled, but the update must not trust that alone.
      s.send(OpenFailureMessage.ClickedUpdateWithoutCopy())
        .send(OpenFailureMessage.TypedConfirmWord({ text: "Update" }))
        .send(OpenFailureMessage.ClickedConfirmWithoutCopy())
        .expectNone();
      s.send(OpenFailureMessage.TypedConfirmWord({ text: "update" }))
        .send(OpenFailureMessage.ClickedConfirmWithoutCopy())
        .expectExact(UpdateWithoutCopy)
        .resolve(UpdateWithoutCopy, OpenFailureMessage.FailedUpdateWithoutCopy({ message: "x" }));
    }),
  ));
