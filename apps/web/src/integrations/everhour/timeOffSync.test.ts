import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Reads } from "@/data/Reads";
import { at, connect, DAY, entry, everhour, exec, KEY, linearTask, OTHER, OTHER_KEY, off, run, savedTimeOff } from "./testing";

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

/** linday's time off with its days, as `source:id first..last`. */
const timeOffDays = Effect.gen(function* () {
  return (yield* (yield* Reads).timeOff).map((t) => `${t.source}:${t.sourceId} ${t.startDay}..${t.endDay}`);
});

test("disconnecting removes Everhour's time off from today on and keeps the days before; reconnecting the same account reads it back without doubles", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      // Read in July, when its July vacation was in reach.
      yield* at("2026-07-02T09:00");
      ev.timeOff = [off("old", "2026-07-01")];
      const sync = yield* connect;
      yield* sync.sync;
      // Today (12 November): more than 90 days later, so a read no longer reaches July.
      yield* at(`${DAY}T09:00`);
      ev.timeOff = [
        off("old", "2026-07-01"),
        off("recent", "2026-11-02"),
        off("span", "2026-11-10", { endDay: "2026-11-13" }),
        off("today", DAY),
        off("ahead", "2026-12-24"),
      ];
      yield* exec({
        _tag: "ReplaceTimeOff",
        source: "calendar",
        from: "2026-11-01",
        to: "2026-12-31",
        entries: [off("1", "2026-12-25")],
      });
      yield* sync.syncAll;
      const connected = yield* timeOffDays;
      yield* sync.disconnect;
      const disconnected = yield* timeOffDays;
      yield* at(`${DAY}T09:05`);
      yield* sync.connect(KEY);
      yield* sync.sync;
      return { connected, disconnected, reconnected: yield* timeOffDays };
    }),
  );
  expect(result).toEqual({
    connected: [
      "everhour:old 2026-07-01..2026-07-01",
      "everhour:recent 2026-11-02..2026-11-02",
      "everhour:span 2026-11-10..2026-11-13",
      "everhour:today 2026-11-12..2026-11-12",
      "everhour:ahead 2026-12-24..2026-12-24",
      "calendar:1 2026-12-25..2026-12-25",
    ],
    // Past days stay as Everhour had them, also those a new read would not reach; another source's stay.
    disconnected: [
      "everhour:old 2026-07-01..2026-07-01",
      "everhour:recent 2026-11-02..2026-11-02",
      "everhour:span 2026-11-10..2026-11-11",
      "calendar:1 2026-12-25..2026-12-25",
    ],
    // The same entries again, each once; the one cut at today runs on as in Everhour.
    reconnected: [
      "everhour:old 2026-07-01..2026-07-01",
      "everhour:recent 2026-11-02..2026-11-02",
      "everhour:span 2026-11-10..2026-11-13",
      "everhour:today 2026-11-12..2026-11-12",
      "everhour:ahead 2026-12-24..2026-12-24",
      "calendar:1 2026-12-25..2026-12-25",
    ],
  });
});

test("past time off kept from a disconnected account goes when another account is connected and starts clean", async () => {
  const ev = everhour();
  ev.users[OTHER_KEY] = { id: OTHER, name: "Other User", teamName: "Acme" };
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      ev.timeOff = [off("1", "2026-11-02"), off("2", "2026-12-24")];
      yield* exec({
        _tag: "ReplaceTimeOff",
        source: "calendar",
        from: "2026-11-01",
        to: "2026-11-30",
        entries: [off("1", "2026-11-20")],
      });
      const sync = yield* connect;
      yield* sync.sync;
      yield* sync.disconnect;
      const disconnected = yield* timeOffDays;
      // The other account has no time off (the fake answers every key alike, so none is offered).
      ev.timeOff = [];
      yield* sync.connect(OTHER_KEY, { startClean: true });
      return { disconnected, other: yield* timeOffDays };
    }),
  );
  expect(result).toEqual({
    disconnected: ["everhour:1 2026-11-02..2026-11-02", "calendar:1 2026-11-20..2026-11-20"],
    other: ["calendar:1 2026-11-20..2026-11-20"],
  });
});

test("time off entered while Everhour cannot read it is accepted, and stays listed and deletable once Everhour can read it again", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      ev.timeOffFails = "forbidden";
      const sync = yield* connect;
      yield* sync.sync;
      const own = Effect.gen(function* () {
        const read = yield* (yield* Reads).ownTimeOff;
        return { ids: read.entries.map((entry) => entry.sourceId), everhourTimeOff: read.everhourTimeOff };
      });
      const denied = yield* own;
      // Nothing comes from Everhour, so the user enters a public holiday here.
      yield* exec({
        _tag: "SaveTimeOff",
        id: "h1",
        startDay: "2026-11-11",
        endDay: "2026-11-11",
        portion: "full",
        minutes: null,
        kind: "Public holiday",
      });
      const entered = yield* own;
      // Access is given: Everhour supplies time off again, and the entry made meanwhile stays.
      yield* at(`${DAY}T10:30`);
      ev.timeOffFails = null;
      ev.timeOff = [off("1", "2026-12-24")];
      yield* sync.sync;
      const granted = yield* own;
      yield* exec({ _tag: "DeleteTimeOff", id: "h1" });
      return { denied, entered, granted, deleted: yield* own, all: yield* timeOffDays };
    }),
  );
  expect(result).toEqual({
    denied: { ids: [], everhourTimeOff: false },
    entered: { ids: ["h1"], everhourTimeOff: false },
    granted: { ids: ["h1"], everhourTimeOff: true },
    deleted: { ids: [], everhourTimeOff: true },
    all: ["everhour:1 2026-12-24..2026-12-24"],
  });
});
