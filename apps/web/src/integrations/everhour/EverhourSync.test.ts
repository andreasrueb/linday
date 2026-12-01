import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { at, connect, DAY, entry, everhour, linearTask, ms, run } from "./testing";

test("after a 429 with Retry-After, no request goes to Everhour until the wait is over", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T08:00`, `${DAY}T08:30`);
      ev.limitedUntilMs = ms(`${DAY}T09:02`);
      yield* sync.sync;
      const limited = { requests: ev.requests, lastError: Option.map(yield* sync.connection, (c) => c.lastError) };
      yield* at(`${DAY}T09:01`);
      yield* sync.sync;
      yield* sync.syncAll;
      const waited = ev.requests;
      yield* at(`${DAY}T09:02`);
      yield* sync.sync;
      return { limited, waited, after: Option.map(yield* sync.connection, (c) => c.lastError) };
    }),
  );
  expect(result).toEqual({
    limited: { requests: 2, lastError: Option.some("Too many requests (429).") },
    waited: 2,
    after: Option.some(null),
  });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_800 }]);
});
