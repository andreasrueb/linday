import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as Reactivity from "effect/reactivity/Reactivity";
import { liveReadAcrossPatch } from "./live";

test("after a write a board is read again; the stream reopened after it takes that read once, and none from before it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      let reads = 0;
      const board = yield* liveReadAcrossPatch(
        ["tasks"],
        ({ day }: { readonly day: string }) => day,
        () => Effect.sync(() => ++reads),
      );

      // Watched, then a write: the stream reads again.
      const watched = yield* Effect.forkChild(Stream.runCollect(Stream.take(board({ day: "d" }), 2)), {
        startImmediately: true,
      });
      while (reads < 1) yield* Effect.yieldNow;
      yield* reactivity.invalidate(["tasks"]);
      const first = yield* Fiber.join(watched);

      // The patch's Command succeeded: the stream reopens and takes the read made after the write.
      const reopened = yield* Stream.runCollect(Stream.take(board({ day: "d" }), 1));
      // Opened again without a write: a read of its own.
      const later = yield* Stream.runCollect(Stream.take(board({ day: "d" }), 1));
      expect({ first, reopened, later, reads }).toEqual({ first: [1, 2], reopened: [2], later: [3], reads: 3 });
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  ));
