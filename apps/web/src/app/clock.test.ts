import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { nowStream } from "./clock";

const START = 1_000_000_000;

test("the time is read at once, then each time the tick asks, and no more after `until`", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(START + 30_500);
      const reads = yield* Effect.forkChild(
        Stream.runCollect(nowStream({ since: START, from: START + 60_000, until: START + 180_000 })),
      );
      // Far past `until`: a stream that kept ticking would not have ended.
      for (let i = 0; i < 10; i++) yield* TestClock.adjust("1 minute");
      expect((yield* Fiber.join(reads)).map((at) => at - START)).toEqual([30_500, 60_000, 120_000, 180_000]);
    }).pipe(Effect.provide(TestClock.layer())),
  ));
