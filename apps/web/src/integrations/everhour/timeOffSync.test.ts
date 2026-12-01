import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { at, connect, DAY, entry, everhour, exec, KEY, linearTask, off, run, savedTimeOff } from "./testing";

test("time off is read from 90 days back to a year ahead; an entry moved or cancelled in Everhour is moved or gone in linday", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      ev.timeOff = [off("1", "2026-11-27", { portion: "half" }), off("2", "2026-12-11"), off("3", "2026-12-25")];
      const sync = yield* connect;
      yield* sync.sync;
      const first = yield* savedTimeOff;
      // An hour later Everhour has 11 December moved to the 18th and Christmas cancelled.
      yield* at(`${DAY}T10:00`);
      ev.timeOff = [off("1", "2026-11-27", { portion: "half" }), off("2", "2026-12-18")];
      yield* sync.sync;
      return { first, second: yield* savedTimeOff, lastError: Option.map(yield* sync.connection, (c) => c.lastError) };
    }),
  );
  expect(result).toEqual({
    first: ["everhour:1 2026-11-27 half", "everhour:2 2026-12-11 full", "everhour:3 2026-12-25 full"],
    second: ["everhour:1 2026-11-27 half", "everhour:2 2026-12-18 full"],
    lastError: Option.some(null),
  });
  expect(ev.timeOffAsked).toEqual([
    { from: "2026-08-14", to: "2027-11-12" },
    { from: "2026-08-14", to: "2027-11-12" },
  ]);
});

test("time off is asked for once an hour, not with every sync, and at once when the user asks", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      yield* sync.sync;
      yield* at(`${DAY}T09:01`);
      yield* sync.sync;
      yield* at(`${DAY}T09:59`);
      yield* sync.sync;
      const withinTheHour = ev.timeOffAsked.length;
      yield* at(`${DAY}T10:00`);
      yield* sync.sync;
      const afterAnHour = ev.timeOffAsked.length;
      yield* at(`${DAY}T10:01`);
      yield* sync.syncAll;
      expect([withinTheHour, afterAnHour, ev.timeOffAsked.length]).toEqual([1, 2, 3]);
    }),
  );
});

test("time off that cannot be read stays as it was and is named as a problem until a read works; the rest of the sync goes on", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      ev.timeOff = [off("1", "2026-11-27")];
      const sync = yield* connect;
      yield* sync.sync;
      const problemOf = Effect.map(sync.connection, (c) => Option.getOrNull(Option.map(c, (c) => c.lastError)));

      // Everhour fails to answer for the time off, and would answer with none.
      yield* at(`${DAY}T10:30`);
      ev.timeOffFails = "unavailable";
      ev.timeOff = [];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:20`);
      yield* sync.sync;
      const denied = { saved: yield* savedTimeOff, problem: yield* problemOf, reachable: (yield* sync.status).reachable };
      // The next sync does not ask again yet, and still says so.
      yield* at(`${DAY}T10:31`);
      yield* sync.sync;
      const stillSaid = yield* problemOf;

      // An answer that cannot be read is no answer either.
      yield* at(`${DAY}T11:30`);
      ev.timeOffFails = "invalidResponse";
      yield* sync.sync;
      const unreadable = yield* savedTimeOff;

      // It works again, and the time off is in fact gone.
      yield* at(`${DAY}T12:30`);
      ev.timeOffFails = null;
      yield* sync.sync;
      return { denied, stillSaid, unreadable, after: { saved: yield* savedTimeOff, problem: yield* problemOf } };
    }),
  );
  const problem = "Time off could not be read from Everhour, so it may be out of date. (Everhour is not available (503).)";
  expect(result).toEqual({
    denied: { saved: ["everhour:1 2026-11-27 full"], problem, reachable: true },
    stillSaid: problem,
    unreadable: ["everhour:1 2026-11-27 full"],
    after: { saved: [], problem: null },
  });
  // The time tracked meanwhile was sent all the same.
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_200 }]);
  expect(ev.timeOffAsked).toHaveLength(4);
});

test("an account Everhour does not let read time off (403, 404) keeps tracking: no problem, a calm note, saved time off kept", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      ev.timeOff = [off("1", "2026-11-27")];
      const sync = yield* connect;
      yield* sync.sync;
      const seen = Effect.gen(function* () {
        const connection = Option.getOrThrow(yield* sync.connection);
        return {
          lastError: connection.lastError,
          unavailable: connection.timeOffUnavailable === true,
          saved: yield* savedTimeOff,
        };
      });
      yield* at(`${DAY}T10:30`);
      ev.timeOffFails = "forbidden";
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:20`);
      yield* sync.sync;
      const forbidden = yield* seen;
      yield* at(`${DAY}T11:30`);
      ev.timeOffFails = "notFound";
      yield* sync.sync;
      const notFound = yield* seen;
      // Access is given: the note goes, and time off is read again.
      yield* at(`${DAY}T12:30`);
      ev.timeOffFails = null;
      ev.timeOff = [off("2", "2026-12-04")];
      yield* sync.sync;
      return { forbidden, notFound, granted: yield* seen };
    }),
  );
  const denied = { lastError: null, unavailable: true, saved: ["everhour:1 2026-11-27 full"] };
  expect(result).toEqual({
    forbidden: denied,
    notFound: denied,
    granted: { lastError: null, unavailable: false, saved: ["everhour:2 2026-12-04 full"] },
  });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_200 }]);
});

test("disconnecting removes Everhour's time off and leaves another source's; reconnecting reads it again at once", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      ev.timeOff = [off("1", "2026-11-27")];
      yield* exec({
        _tag: "ReplaceTimeOff",
        source: "calendar",
        from: "2026-11-01",
        to: "2026-11-30",
        entries: [off("1", "2026-11-20")],
      });
      const sync = yield* connect;
      yield* sync.sync;
      const connected = yield* savedTimeOff;
      yield* sync.disconnect;
      const disconnected = yield* savedTimeOff;
      yield* at(`${DAY}T09:05`);
      yield* sync.connect(KEY);
      yield* sync.sync;
      return { connected, disconnected, reconnected: yield* savedTimeOff };
    }),
  );
  expect(result).toEqual({
    connected: ["calendar:1 2026-11-20 full", "everhour:1 2026-11-27 full"],
    disconnected: ["calendar:1 2026-11-20 full"],
    reconnected: ["calendar:1 2026-11-20 full", "everhour:1 2026-11-27 full"],
  });
});
