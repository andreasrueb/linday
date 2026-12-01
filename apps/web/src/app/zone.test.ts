import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { AppMessage, readToday } from "./App";
import { SystemZone, systemZoneChange } from "./zone";

test("a change of the system's time zone is seen within a minute, once; the zone the app runs in is not", async () => {
  const seen = await Effect.runPromise(
    Effect.gen(function* () {
      let system = "Europe/Zurich";
      const watch = yield* Stream.runCollect(systemZoneChange).pipe(
        Effect.provideService(SystemZone, () => system),
        Effect.forkChild,
      );
      // Ten minutes in the same zone: nothing.
      yield* TestClock.adjust("10 minutes");
      const before = watch.pollUnsafe();
      // Landed in Tokyo: seen at the next check.
      system = "Asia/Tokyo";
      yield* TestClock.adjust("1 minute");
      return { before, after: yield* Fiber.join(watch) };
    }).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(DateTime.CurrentTimeZone, DateTime.zoneMakeNamedUnsafe("Europe/Zurich")),
    ),
  );
  expect(seen).toEqual({ before: undefined, after: [true] });
});

test("back in the window, a changed system zone is reported instead of today's date", async () => {
  const read = (system: string) =>
    Effect.runPromise(
      readToday.pipe(
        Effect.provideService(SystemZone, () => system),
        Effect.provideService(DateTime.CurrentTimeZone, DateTime.zoneMakeNamedUnsafe("Europe/Zurich")),
        Effect.provide(TestClock.layer()),
      ),
    );
  expect([await read("Europe/Zurich"), await read("America/New_York")]).toEqual([
    AppMessage.CompletedReadToday({ today: "1970-01-01" }),
    AppMessage.ChangedSystemZone(),
  ]);
});
