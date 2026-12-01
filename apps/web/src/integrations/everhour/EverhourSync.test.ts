import { expect, test } from "bun:test";
import type { Command, TimeOffEntry } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin } from "@/data/Admin";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { IntegrationHooks, IssueFollower } from "@/data/integrations";
import { SecretVault } from "@/data/secrets";
import { StorageGuard } from "@/data/StorageGuard";
import { migrations } from "@/data/migrations";
import { installedIntegrations } from "@/data/services";
import { workedTodayMinutes } from "@/lib/balance";
import { setLocalTime, type TestServices, testLayer } from "@/data/testing";
import { EverhourApi, EverhourError, type EverhourKey, type TimeRecord } from "./EverhourApi";
import { EverhourSync, monthsOf, outsideShares } from "./EverhourSync";
import { type EverhourTaskRef, everhourStamp } from "./plan";

const KEY = "everhour_test_key";
const ME = 7;
const DAY = "2026-11-12";

const TASKS: EverhourTaskRef[] = [
  { id: "ev:241", name: "Dark mode toggle [WEB-241]", open: true },
  { id: "ev:24", name: "Content model [WEB-24 > WEB-21]", open: false },
  { id: "ev:ops7", name: "Standup [OPS-7]", open: true },
  { id: "ev:web2", name: "Planning [WEB-2]", open: true },
];

type Call =
  | { readonly call: "add"; readonly task: string; readonly day: string; readonly seconds: number }
  | { readonly call: "set"; readonly task: string; readonly day: string; readonly seconds: number }
  | { readonly call: "start"; readonly task: string; readonly day: string }
  | { readonly call: "stop" };

/** An Everhour account the tests change between syncs; behaves as checked on 2026-11-12. */
interface Everhour {
  /** The accounts, by API key. */
  users: Record<string, { id: number; name: string; teamName: string }>;
  /** Records of every user; `userId` absent: the user `ME`. */
  records: Array<TimeRecord & { taskId: string; userId?: number }>;
  timer: { taskId: string; day: string; startedMs: number } | null;
  /** Days locked for a reason that can lift (a completed task, an approved timesheet). */
  lockedDays: string[];
  /** Days before this one the team's policy has closed for changes; `null`: none. */
  closedBefore: string | null;
  /** Every call fails as if Everhour were down. */
  down: boolean;
  /** Every call is refused as if the key were revoked. */
  revoked: boolean;
  /** Until when every call is answered 429 with `Retry-After`. */
  limitedUntilMs: number;
  /** How many requests reached Everhour. */
  requests: number;
  /** Calls that happen, but whose answer is lost. */
  loseAnswer: Array<"addTime" | "startTimer">;
  /** Calls lost on the way: they never reach Everhour. */
  loseRequest: Array<"addTime">;
  /** Records come back without their history (`null`, as `normalizeRecord` reads it). */
  dropHistory: boolean;
  /** Runs inside the next `setTime`, before it writes: a change made in Everhour meanwhile. */
  beforeSet: (() => void) | null;
  /** Runs inside the next `addTime`, after it wrote: a change made in linday meanwhile. */
  duringAdd: Effect.Effect<void> | null;
  /** Runs while a timer start is on its way, once (the user acts meanwhile). */
  duringStart: Effect.Effect<void> | null;
  /** The user's approved time off. */
  timeOff: TimeOffEntry[];
  /** How the time-off answer fails while everything else works; `null`: it does not. */
  timeOffFails: "forbidden" | "notFound" | "unavailable" | "invalidResponse" | null;
  /** The ranges time off was asked for. */
  timeOffAsked: Array<{ from: string; to: string }>;
  /** The writes Everhour accepted, in order. */
  calls: Call[];
  /** The writes Everhour refused (a locked day), in order. */
  refused: Call[];
}

const everhour = (): Everhour => ({
  users: { [KEY]: { id: ME, name: "Test User", teamName: "Acme" } },
  records: [],
  timer: null,
  lockedDays: [],
  closedBefore: null,
  down: false,
  revoked: false,
  limitedUntilMs: 0,
  requests: 0,
  loseAnswer: [],
  loseRequest: [],
  dropHistory: false,
  beforeSet: null,
  duringAdd: null,
  duringStart: null,
  timeOff: [],
  timeOffFails: null,
  timeOffAsked: [],
  calls: [],
  refused: [],
});

let nextId = 1;

const nameOf = (taskId: string) => TASKS.find((task) => task.id === taskId)?.name ?? taskId;

/** Adds to the record of a task and day, as `POST /time` and a stopped timer do. */
const book = (ev: Everhour, taskId: string, day: string, seconds: number, action: string, now: number, user = ME) => {
  let record = ev.records.find((r) => r.taskId === taskId && r.day === day && (r.userId ?? ME) === user);
  if (record === undefined) {
    record = {
      id: nextId++,
      taskId,
      taskName: nameOf(taskId),
      day,
      seconds: 0,
      locked: false,
      lockReasons: [],
      history: [],
      ...(user === ME ? {} : { userId: user }),
    };
    ev.records.push(record);
  }
  const updated = {
    ...record,
    seconds: record.seconds + seconds,
    history: [
      ...record.history!,
      { id: nextId++, action, time: seconds, createdAt: everhourStamp(now), createdBy: user, previousTime: record.seconds },
    ],
  };
  ev.records = ev.records.map((r) => (r.id === record.id ? updated : r));
  return updated;
};

/** Why Everhour locks a day now, as a record's `lockReasons` says. */
const lockReasonsOf = (ev: Everhour, day: string): string[] => [
  ...(ev.closedBefore !== null && day < ev.closedBefore ? ["date"] : []),
  ...(ev.lockedDays.includes(day) ? ["completed_task"] : []),
];

/** A record as Everhour answers it: locked or not as of now. */
const withLock = (ev: Everhour, record: TimeRecord & { taskId: string }) => {
  const lockReasons = lockReasonsOf(ev, record.day);
  return { ...record, locked: lockReasons.length > 0, lockReasons };
};

/** Time added in Everhour itself (the web, the phone): not a call linday made. */
const addInEverhour = (ev: Everhour, taskId: string, day: string, seconds: number, at: number) => {
  book(ev, taskId, day, seconds, "ADD", at);
};

/** A timer started in Everhour itself; a running one is stopped and booked first. */
const startInEverhour = (ev: Everhour, taskId: string, day: string, at: number) => {
  stopTimer(ev, at);
  ev.timer = { taskId, day, startedMs: at };
};

/** Stops the timer and books the run to its start date, rounded up to whole minutes. */
const stopTimer = (ev: Everhour, now: number) => {
  const timer = ev.timer;
  if (timer === null) return;
  ev.timer = null;
  book(ev, timer.taskId, timer.day, Math.max(60, Math.ceil((now - timer.startedMs) / 60_000) * 60), "TIMER", now);
};

const fakeEverhour = (ev: Everhour) => {
  const reach = Effect.fnUntraced(function* (key: EverhourKey) {
    const user = ev.users[Redacted.value(key)];
    if (ev.down) return yield* new EverhourError({ reason: "unavailable", message: "Everhour is not available (503)." });
    ev.requests++;
    const now = yield* Clock.currentTimeMillis;
    if (now < ev.limitedUntilMs) {
      const retryAfterMs = Math.ceil((ev.limitedUntilMs - now) / 1000) * 1000;
      return yield* new EverhourError({ reason: "unavailable", status: 429, retryAfterMs, message: "Too many requests (429)." });
    }
    if (user === undefined || ev.revoked) {
      return yield* new EverhourError({ reason: "unauthorized", message: "Everhour did not accept the API key." });
    }
    return user;
  });
  /** A record as Everhour answers it, with or without its history. */
  const answered = (record: TimeRecord & { taskId: string }) =>
    withLock(ev, ev.dropHistory ? { ...record, history: null } : record);
  const answer = <A>(call: "addTime" | "startTimer", value: A) => {
    if (!ev.loseAnswer.includes(call)) return Effect.succeed(value);
    ev.loseAnswer = ev.loseAnswer.filter((c) => c !== call);
    return Effect.fail(new EverhourError({ reason: "unavailable", message: "The answer was lost." }));
  };
  const locked = new EverhourError({ reason: "locked", message: "This time is locked, check team permissions." });
  const tooOld = new EverhourError({
    reason: "dateLocked",
    message: "This time entry is too old for editing according to your team policy",
  });
  return Layer.succeed(
    EverhourApi,
    EverhourApi.of({
      me: Effect.fn("fake.me")(function* (key: EverhourKey) {
        return yield* reach(key);
      }),
      searchTasks: Effect.fn("fake.searchTasks")(function* (key: EverhourKey, query: string) {
        yield* reach(key);
        return TASKS.filter((task) => task.name.includes(query));
      }),
      records: Effect.fn("fake.records")(function* (key: EverhourKey, userId: number, from: string, to: string) {
        yield* reach(key);
        return ev.records.filter((r) => r.day >= from && r.day <= to && (r.userId ?? ME) === userId).map(answered);
      }),
      timeOff: Effect.fn("fake.timeOff")(function* (key: EverhourKey, _userId: number, from: string, to: string) {
        yield* reach(key);
        ev.timeOffAsked.push({ from, to });
        switch (ev.timeOffFails) {
          case null:
            break;
          case "forbidden":
            return yield* new EverhourError({ reason: "forbidden", status: 403, message: "Everhour denied access (403)." });
          case "notFound":
            return yield* new EverhourError({ reason: "rejected", status: 404, message: "HTTP 404" });
          case "unavailable":
            return yield* new EverhourError({ reason: "unavailable", status: 503, message: "Everhour is not available (503)." });
          case "invalidResponse":
            return yield* new EverhourError({ reason: "invalidResponse", message: "Everhour's time off could not be read." });
        }
        return ev.timeOff.filter((entry) => entry.endDay >= from && entry.startDay <= to);
      }),
      addTime: Effect.fn("fake.addTime")(function* (key, entry) {
        yield* reach(key);
        const reasons = lockReasonsOf(ev, entry.day);
        if (reasons.length > 0) {
          ev.refused.push({ call: "add", task: entry.taskId, day: entry.day, seconds: entry.seconds });
          return yield* reasons.includes("date") ? tooOld : locked;
        }
        if (ev.loseRequest.includes("addTime")) {
          ev.loseRequest = ev.loseRequest.filter((c) => c !== "addTime");
          return yield* new EverhourError({ reason: "unavailable", message: "The request was lost." });
        }
        const now = yield* Clock.currentTimeMillis;
        const record = book(ev, entry.taskId, entry.day, entry.seconds, "ADD", now, entry.userId);
        ev.calls.push({ call: "add", task: entry.taskId, day: entry.day, seconds: entry.seconds });
        const during = ev.duringAdd;
        ev.duringAdd = null;
        if (during !== null) yield* during;
        return yield* answer("addTime", answered(record));
      }),
      setTime: Effect.fn("fake.setTime")(function* (key: EverhourKey, recordId: number, seconds: number) {
        yield* reach(key);
        ev.beforeSet?.();
        ev.beforeSet = null;
        const record = ev.records.find((r) => r.id === recordId)!;
        if (withLock(ev, record).locked) {
          ev.refused.push({ call: "set", task: record.taskId, day: record.day, seconds });
          return yield* locked;
        }
        const now = yield* Clock.currentTimeMillis;
        const updated = book(ev, record.taskId, record.day, seconds - record.seconds, "EDIT", now, record.userId);
        ev.calls.push({ call: "set", task: record.taskId, day: record.day, seconds });
        return answered(updated);
      }),
      currentTimer: Effect.fn("fake.currentTimer")(function* (key: EverhourKey) {
        yield* reach(key);
        return ev.timer === null
          ? Option.none()
          : Option.some({
              taskId: ev.timer.taskId,
              taskName: nameOf(ev.timer.taskId),
              startedAt: everhourStamp(ev.timer.startedMs),
            });
      }),
      startTimer: Effect.fn("fake.startTimer")(function* (key: EverhourKey, taskId: string, day: string) {
        yield* reach(key);
        const now = yield* Clock.currentTimeMillis;
        stopTimer(ev, now);
        ev.timer = { taskId, day, startedMs: now };
        ev.calls.push({ call: "start", task: taskId, day });
        const during = ev.duringStart;
        ev.duringStart = null;
        if (during !== null) yield* during;
        return yield* answer("startTimer", { taskId, taskName: nameOf(taskId), startedAt: everhourStamp(now) });
      }),
      stopTimer: Effect.fn("fake.stopTimer")(function* (key: EverhourKey) {
        yield* reach(key);
        stopTimer(ev, yield* Clock.currentTimeMillis);
        ev.calls.push({ call: "stop" });
      }),
    }),
  );
};

/** The desktop app's vault, with a stand-in for the Keychain. */
const keychain = SecretVault.keychain({
  encryptSecret: async (secret) => `sealed:${[...secret].reverse().join("")}`,
  decryptSecret: async (sealed) => [...sealed.slice("sealed:".length)].reverse().join(""),
});

const run = <A, E>(
  ev: Everhour,
  effect: Effect.Effect<A, E, EverhourSync | TestServices>,
  vault: Layer.Layer<SecretVault> = keychain,
  follower: Layer.Layer<never, never, TestServices> = Layer.empty,
  migrations?: Migrator.Loader,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        EverhourSync.layer.pipe(
          Layer.provide(follower),
          Layer.provideMerge(
            testLayer({
              hooks: IntegrationHooks.fromLinks.pipe(Layer.provide(installedIntegrations)),
              ...(migrations === undefined ? {} : { migrations }),
            }),
          ),
          Layer.provide(Layer.mergeAll(fakeEverhour(ev), vault)),
        ),
      ),
      Effect.scoped,
    ),
  );

const at = setLocalTime;

const ms = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: "Europe/Zurich", adjustForTimeZone: true }));

const exec = Effect.fnUntraced(function* (command: Command) {
  return yield* (yield* Commands).execute(command);
});

/** A task imported from Linear, as LinearSync links it. */
const linearTask = Effect.fnUntraced(function* (id: string, key: string) {
  yield* exec({ _tag: "CreateTask", id, title: `Issue ${key}` });
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO integration_task_links (integration_id, task_id, external_id, remote, state)
             VALUES ('linear', ${id}, ${`issue-${key}`}, ${`{"identifier":"${key}"}`}, 'linked')`;
});

const entry = (id: string, taskId: string, from: string, to: string) =>
  exec({ _tag: "AddTimeEntry", id, taskId, time: { _tag: "Interval", startedAtMs: ms(from), endedAtMs: ms(to) } });

const connect = Effect.gen(function* () {
  const sync = yield* EverhourSync;
  yield* sync.connect(KEY);
  return sync;
});

/** Everhour's records as the user's timesheet shows them. */
const timesheet = (ev: Everhour) => ev.records.map((r) => ({ task: r.taskId, day: r.day, seconds: r.seconds }));

/** A task's entries, linday's own and those pulled from Everhour. */
const entriesOf = Effect.fnUntraced(function* (taskId: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT id, duration_ms, source FROM time_entries WHERE task_id = ${taskId} ORDER BY source = 'integration', id`;
});

const bookings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT task_id, day, booked_s, state FROM everhour_bookings ORDER BY task_id, day`;
});

test("connecting outside the desktop app is refused and stores nothing", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      const sync = yield* EverhourSync;
      const error = yield* Effect.flip(sync.connect(KEY));
      return { error: error._tag, connection: yield* sync.connection };
    }),
    SecretVault.plain,
  );
  expect(result).toEqual({ error: "EverhourDesktopOnly", connection: Option.none() });
});

test("time tracked before connecting counts as booked; later time is sent once, in whole minutes", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T08:00`, `${DAY}T08:40`);
      const sync = yield* connect;
      yield* sync.sync;
      expect(ev.calls).toEqual([]);

      yield* at(`${DAY}T11:00`);
      yield* entry("e2", "a", `${DAY}T10:00`, `${DAY}T10:24:30`);
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("the Everhour timer follows linday's, also across a switch, and what it booked is not sent again", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "WEB-24");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      const running = ev.timer?.taskId;
      yield* at(`${DAY}T09:20:10`);
      yield* exec({ _tag: "Start", taskId: "b" });
      yield* sync.sync;
      yield* at(`${DAY}T09:45`);
      yield* exec({ _tag: "Pause", taskId: "b" });
      yield* sync.sync;
      yield* sync.sync;
      return { running, bookings: yield* bookings };
    }),
  );
  expect(result.running).toBe("ev:241");
  // The closed WEB-24 task is the only one with that key, so it is used (and its time may be locked).
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:24", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 1_260 },
    { task: "ev:24", day: DAY, seconds: 1_500 },
  ]);
  expect(result.bookings).toEqual([
    { taskId: "a", day: DAY, bookedS: 1_260, state: "synced" },
    { taskId: "b", day: DAY, bookedS: 1_500, state: "synced" },
  ]);
});

test("a run stopped within its first second is booked once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:00:00.400`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 60 }]);
});

test("connecting while the Everhour timer already runs on the task: linday takes it over and books nothing twice", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T08:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.timer = { taskId: "ev:241", day: DAY, startedMs: ms(`${DAY}T08:00`) };
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  // Everhour's timer is not restarted: it runs on and books the whole run when linday pauses.
  expect(ev.calls).toEqual([{ call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 5_400 }]);
});

test("connecting while Everhour's timer runs on the task since later than linday's: the time before goes at once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T08:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.timer = { taskId: "ev:241", day: DAY, startedMs: ms(`${DAY}T08:30`) };
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("connecting while linday's timer runs and Everhour's does not: Everhour starts now, the time before is sent", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T08:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 3_600 },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 5_400 }]);
});

test("a session tracked while Everhour is down is sent when it is back", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.down = true;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      const whileDown = Option.map(yield* sync.connection, (c) => c.lastError);
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      ev.down = false;
      yield* sync.sync;
      return { whileDown, after: Option.map(yield* sync.connection, (c) => c.lastError) };
    }),
  );
  expect(result).toEqual({ whileDown: Option.some("Everhour is not available (503)."), after: Option.some(null) });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_200 }]);
});

test("time added in linday while a correction is on its way is sent too", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      const commands = yield* Commands;
      ev.duringAdd = commands
        .execute({
          _tag: "AddTimeEntry",
          id: "e2",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:30`), endedAtMs: ms(`${DAY}T10:40`) },
        })
        .pipe(Effect.orDie, Effect.asVoid);
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
  ]);
});

test("a correction whose answer was lost is found in the record's history, not sent again", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.loseAnswer = ["addTime"];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_500 }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("shortening an entry takes the time back, keeping time added in Everhour meanwhile", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      yield* sync.sync;
      yield* exec({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:20`) } });
      yield* sync.sync;
      const afterShortening = timesheet(ev);
      // Someone adds 5 minutes in Everhour while linday takes 10 back.
      ev.beforeSet = () => addInEverhour(ev, "ev:241", DAY, 300, ms(`${DAY}T11:00`));
      yield* exec({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:10`) } });
      yield* sync.sync;
      return { afterShortening, entries: yield* entriesOf("a") };
    }),
  );
  expect(result.afterShortening).toEqual([{ task: "ev:241", day: DAY, seconds: 1_200 }]);
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_200 },
    { call: "set", task: "ev:241", day: DAY, seconds: 600 },
    { call: "set", task: "ev:241", day: DAY, seconds: 900 },
  ]);
  // linday shows Everhour's total: its own 10 minutes and the 5 added there.
  expect(result.entries).toEqual([
    { id: "e1", durationMs: 600_000, source: "manual" },
    { id: `everhour:a:${DAY}`, durationMs: 300_000, source: "integration" },
  ]);
});

test("time added in Everhour shows in linday and is never sent back; time removed there is not put back", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const added = yield* entriesOf("a");
      // linday's own change goes alone, next to the time from Everhour.
      yield* entry("e2", "a", `${DAY}T10:00`, `${DAY}T10:10`);
      yield* sync.sync;
      const together = yield* entriesOf("a");
      addInEverhour(ev, "ev:241", DAY, 300, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const grown = yield* entriesOf("a");
      // Everhour drops below linday's share, then the record disappears: the
      // time from Everhour goes each time, and nothing is sent.
      ev.records = ev.records.map((r) => ({ ...r, seconds: 1_200 }));
      yield* sync.sync;
      const dropped = yield* entriesOf("a");
      ev.records = ev.records.map((r) => ({ ...r, seconds: 3_000 }));
      yield* sync.sync;
      ev.records = [];
      yield* sync.sync;
      const vanished = yield* entriesOf("a");
      // linday's next change sends only itself, not what Everhour no longer holds.
      yield* entry("e3", "a", `${DAY}T11:00`, `${DAY}T11:05`);
      yield* sync.sync;
      return { added, together, grown, dropped, vanished };
    }),
  );
  const own = [
    { id: "e1", durationMs: 1_800_000, source: "manual" },
    { id: "e2", durationMs: 600_000, source: "manual" },
  ];
  const fromEverhour = { id: `everhour:a:${DAY}`, durationMs: 900_000, source: "integration" };
  expect(result).toEqual({
    added: [own[0]!, fromEverhour],
    together: [...own, fromEverhour],
    grown: [...own, { ...fromEverhour, durationMs: 1_200_000 }],
    dropped: own,
    vanished: own,
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:241", day: DAY, seconds: 300 },
  ]);
});

test("an import does not count time from Everhour as linday's", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.exportSnapshot, { dryRun: false });
      // After an import the app reloads (a new guard); a change to an imported day sends only the change.
      yield* Ref.set((yield* StorageGuard).replaced, false);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE time_entries SET ended_at_ms = ${ms(`${DAY}T09:35`)}, duration_ms = ${35 * 60_000} WHERE id = 'e1'`;
      yield* sql`UPDATE everhour_bookings SET state = 'dirty' WHERE task_id = 'a'`;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: DAY, seconds: 300 },
  ]);
});

test("a timer started in Everhour runs in linday from its start, and pausing in linday stops it", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      startInEverhour(ev, "ev:241", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const running = yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      return { running, entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries` };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: ms(`${DAY}T09:00`) }],
    entries: [{ startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:30`) }],
  });
  expect(ev.calls).toEqual([{ call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a timer started in Everhour on a task linday has none for runs on a booked task, also after it was finished", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const tasks = sql`SELECT id, title, status, running_since_ms, presence FROM tasks`;
      const firstDay = yield* tasks;
      const onBoard = yield* sql`SELECT task_id, day FROM task_days`;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "everhour:ev:ops7" });
      yield* sync.sync;
      const entries = (yield* entriesOf("everhour:ev:ops7")).map(({ durationMs, source }) => ({ durationMs, source }));
      yield* exec({ _tag: "Finish", taskId: "everhour:ev:ops7" });
      yield* at(`${NEXT}T10:00`);
      yield* exec({ _tag: "DayChange" });
      startInEverhour(ev, "ev:ops7", NEXT, ms(`${NEXT}T10:00`));
      yield* at(`${NEXT}T10:05`);
      yield* sync.sync;
      return { firstDay, onBoard, entries, nextDay: yield* tasks, elsewhere: (yield* sync.attention).elsewhere };
    }),
  );
  expect(result).toEqual({
    firstDay: [
      { id: "everhour:ev:ops7", title: "Standup [OPS-7]", status: "started", runningSinceMs: ms(`${DAY}T09:00`), presence: "booked" },
    ],
    onBoard: [{ taskId: "everhour:ev:ops7", day: DAY }],
    // Everhour's booking of the run is linday's own entry, not pulled again.
    entries: [{ durationMs: 1_800_000, source: "timer" }],
    nextDay: [
      { id: "everhour:ev:ops7", title: "Standup [OPS-7]", status: "started", runningSinceMs: ms(`${NEXT}T10:00`), presence: "booked" },
    ],
    elsewhere: [],
  });
  expect(ev.calls).toEqual([{ call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("a timer started in Everhour on a task several linday tasks book to, or one the user unlinked, starts nothing", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "r", title: "Retro" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.chooseTask("r", TASKS[2]!);
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      // The task made for an Everhour task once, then unlinked by the user.
      yield* exec({ _tag: "CreateTask", id: "everhour:ev:241", title: "Dark mode toggle [WEB-241]" });
      startInEverhour(ev, "ev:241", DAY, ms(`${DAY}T09:20`));
      yield* at(`${DAY}T09:30`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id, running_since_ms FROM tasks ORDER BY id`;
    }),
  );
  expect(result).toEqual([
    { id: "everhour:ev:241", runningSinceMs: null },
    { id: "m", runningSinceMs: null },
    { id: "r", runningSinceMs: null },
  ]);
});

test("switching tasks in Everhour switches linday's timer at the same time", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:20`));
      yield* at(`${DAY}T09:21`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`,
        entries: yield* sql`SELECT task_id, started_at_ms, ended_at_ms FROM time_entries`,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ id: "m", runningSinceMs: ms(`${DAY}T09:20`) }],
    entries: [{ taskId: "a", startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:20`) }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }]);
});

test("a day locked for a reason that can lift is sent again after 1, 2, 4 ... hours and at once on Sync now, until Everhour takes it", async () => {
  const ev = everhour();
  ev.lockedDays = ["2026-11-10"];
  const add = { call: "add", task: "ev:241", day: "2026-11-10", seconds: 1800 } as const;
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-11-10T10:00", "2026-11-10T10:30");
      const triesAt = Effect.fnUntraced(function* (local: string) {
        yield* at(local);
        yield* sync.sync;
        return ev.refused.length;
      });
      expect(yield* triesAt(`${DAY}T09:00`)).toBe(1);
      expect((yield* sync.attention).refused).toEqual([
        {
          taskId: "a",
          title: "Issue WEB-241",
          day: "2026-11-10",
          bookedS: 0,
          state: "refused",
          note: "Everhour has locked this day: This time is locked, check team permissions.",
          localMs: 1_800_000,
          retryAtMs: ms(`${DAY}T10:00`),
        },
      ]);
      expect([
        yield* triesAt(`${DAY}T09:59`),
        yield* triesAt(`${DAY}T10:00`),
        yield* triesAt(`${DAY}T11:59`),
        yield* triesAt(`${DAY}T12:00`),
        yield* triesAt(`${DAY}T15:59`),
        yield* triesAt(`${DAY}T16:00`),
      ]).toEqual([1, 2, 2, 3, 3, 4]);
      yield* at(`${DAY}T16:30`);
      yield* sync.syncAll;
      expect(ev.refused).toEqual([add, add, add, add, add]);

      // Unlocked in Everhour: sent when its wait (16 hours after the fifth refusal) is over.
      ev.lockedDays = [];
      expect(yield* triesAt(`${DAY}T17:00`)).toBe(5);
      expect(ev.calls).toEqual([]);
      yield* triesAt("2026-11-13T08:30");
      expect([ev.calls, yield* bookings, (yield* sync.attention).refused]).toEqual([
        [add],
        [{ taskId: "a", day: "2026-11-10", bookedS: 1800, state: "synced" }],
        [],
      ]);
    }),
  );
});

test("a day the team's policy has closed is refused once and not sent again by itself, also not on Sync now; Try again sends it", async () => {
  const ev = everhour();
  ev.closedBefore = "2026-11-01";
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-10-30T10:00", "2026-10-30T10:30");
      yield* sync.sync;
      yield* at("2026-11-14T09:00");
      yield* sync.sync;
      yield* sync.syncAll;
      expect([ev.refused.length, (yield* sync.attention).refused]).toEqual([
        1,
        [
          {
            taskId: "a",
            title: "Issue WEB-241",
            day: "2026-10-30",
            bookedS: 0,
            state: "refused",
            note: "Everhour no longer takes changes on this day: This time entry is too old for editing according to your team policy",
            localMs: 1_800_000,
            retryAtMs: null,
          },
        ],
      ]);
      yield* sync.resolve("a", "2026-10-30", "retry");
      yield* sync.sync;
      expect([ev.refused.length, ev.calls, yield* bookings]).toEqual([
        2,
        [],
        [{ taskId: "a", day: "2026-10-30", bookedS: 0, state: "refused" }],
      ]);
    }),
  );
});

test("time taken back from a record the team's policy has closed is not asked for and not tried again", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at("2026-10-30T11:00");
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-10-30T10:00", "2026-10-30T10:30");
      yield* sync.sync;
      // November: October is closed now.
      yield* at(`${DAY}T09:00`);
      ev.closedBefore = "2026-11-01";
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms("2026-10-30T10:00"), endedAtMs: ms("2026-10-30T10:10") },
      });
      yield* sync.sync;
      yield* at("2026-11-14T09:00");
      yield* sync.sync;
      expect([ev.calls, ev.refused, yield* bookings]).toEqual([
        [{ call: "add", task: "ev:241", day: "2026-10-30", seconds: 1800 }],
        [],
        [{ taskId: "a", day: "2026-10-30", bookedS: 1800, state: "refused" }],
      ]);
      expect((yield* sync.attention).refused.map((day) => [day.note, day.retryAtMs])).toEqual([
        ["Everhour no longer takes changes on this day: locked (date)", null],
      ]);
    }),
  );
});
test("a timer stopped in Everhour stops linday's at the same time, and nothing more is sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      stopTimer(ev, ms(`${DAY}T09:25`));
      yield* at(`${DAY}T09:26`);
      yield* sync.sync;
      const notice = Option.map(yield* sync.connection, (c) => c.lastError);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`,
        entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries`,
        notice,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: null }],
    entries: [{ startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:25`) }],
    notice: Option.some("Your Everhour timer was stopped outside Linday, so Linday stopped its timer too."),
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("a timer past midnight: Everhour books it all to the start date, and linday takes the rest back", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T23:30`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at("2026-11-13T00:10");
      yield* exec({ _tag: "DayChange" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a timer past midnight stops at midnight also when a pull from Everhour notices the new day first", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T23:30`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "OPS-7");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      // The Mac slept through midnight; the first command after it is the pull of time added in Everhour.
      addInEverhour(ev, "ev:ops7", NEXT, 600, ms(`${NEXT}T07:55`));
      yield* at(`${NEXT}T08:00`);
      yield* sync.sync;
      yield* sync.sync;
      const a = (yield* entriesOf("a")).map(({ durationMs, source }) => ({ durationMs, source }));
      const b = (yield* entriesOf("b")).map(({ durationMs, source }) => ({ durationMs, source }));
      return { a, b };
    }),
  );
  expect(result).toEqual({
    a: [{ durationMs: 1_800_000, source: "timer" }],
    b: [{ durationMs: 600_000, source: "integration" }],
  });
  // Everhour's timer is stopped too, and what it booked over the night is taken back.
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:ops7", day: NEXT, seconds: 600 },
    { task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
});

test("an import while a correction is on its way stops the sync: it writes nothing into the imported data", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const admin = yield* Admin;
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      // The backup holds the entry; importing it counts the entry as booked already.
      ev.duringAdd = Effect.flatMap(admin.exportSnapshot, (backup) => admin.importSnapshot(backup, { dryRun: false })).pipe(
        Effect.orDie,
        Effect.asVoid,
      );
      const exit = yield* Effect.exit(sync.sync);
      return {
        interrupted: Exit.hasInterrupts(exit),
        bookings: yield* bookings,
        outcome: yield* sql`SELECT last_sync_at_ms, last_error FROM integration_connections`,
      };
    }),
  );
  expect(result).toEqual({
    interrupted: true,
    // Not counted twice: the late settle of the correction would add the 30 minutes again.
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "synced" }],
    outcome: [{ lastSyncAtMs: null, lastError: null }],
  });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a task without an Everhour task waits until one is chosen; a skipped task is never sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      const sync = yield* connect;
      yield* entry("e1", "m", `${DAY}T10:00`, `${DAY}T10:45`);
      yield* entry("e2", "p", `${DAY}T11:00`, `${DAY}T11:30`);
      yield* sync.chooseTask("p", null);
      yield* sync.sync;
      const waiting = (yield* sync.attention).unmatched.map(({ taskId, days, localMs }) => ({ taskId, days, localMs }));
      const callsBefore = [...ev.calls];
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.sync;
      return { waiting, callsBefore, after: (yield* sync.attention).unmatched };
    }),
  );
  expect(result).toEqual({ waiting: [{ taskId: "m", days: 1, localMs: 2_700_000 }], callsBefore: [], after: [] });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:ops7", day: DAY, seconds: 2_700 }]);
});

test("a skipped task sends only what changes after it gets an Everhour task, also when matched by its key again", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* sync.chooseTask("p", null);
      yield* sync.chooseTask("a", null);
      yield* entry("e1", "p", "2026-11-11T10:00", "2026-11-11T10:30");
      yield* entry("e2", "p", `${DAY}T09:00`, `${DAY}T09:45`);
      yield* entry("e3", "a", `${DAY}T10:00`, `${DAY}T10:20`);
      yield* sync.sync;
      yield* sync.chooseTask("p", TASKS[2]!);
      yield* sync.clearTask("a");
      yield* sync.sync;
      const callsAfterChoice = [...ev.calls];
      yield* entry("e4", "p", `${DAY}T11:00`, `${DAY}T11:15`);
      yield* entry("e5", "a", `${DAY}T11:15`, `${DAY}T11:25`);
      yield* sync.sync;
      return { callsAfterChoice, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    callsAfterChoice: [],
    bookings: [
      { taskId: "a", day: DAY, bookedS: 1_800, state: "synced" },
      { taskId: "p", day: "2026-11-11", bookedS: 1_800, state: "synced" },
      { taskId: "p", day: DAY, bookedS: 3_600, state: "synced" },
    ],
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:ops7", day: DAY, seconds: 900 },
  ]);
});

test("a timer running on a skipped task when it gets an Everhour task starts Everhour's timer for the time after only", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", null);
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "m" });
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "start", task: "ev:ops7", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("choosing another Everhour task while the timer runs stops Everhour's timer on the old one and starts it on the new one", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Layouts" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[0]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", TASKS[2]!);
      const statusAfterChoice = (yield* sync.status).timer;
      yield* sync.sync;
      const timerAfterSwitch = ev.timer;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      const callsAtPause = [...ev.calls];
      yield* at(`${DAY}T10:05`);
      yield* sync.sync;
      yield* sync.sync;
      return { statusAfterChoice, timerAfterSwitch, callsAtPause, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    statusAfterChoice: { _tag: "Starting", taskId: "a", title: "Layouts" },
    timerAfterSwitch: { taskId: "ev:ops7", day: DAY, startedMs: ms(`${DAY}T09:30`) },
    callsAtPause: [
      { call: "start", task: "ev:241", day: DAY },
      { call: "stop" },
      { call: "start", task: "ev:ops7", day: DAY },
      { call: "stop" },
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 3_600, state: "synced" }],
  });
  expect(ev.calls).toEqual(result.callsAtPause);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 1_800 },
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
  ]);
});

test("forgetting the choice while the timer runs moves Everhour's timer to the task the key finds", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.clearTask("a");
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:ops7", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
    { task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
});

test("a running task set to not be booked stops Everhour's timer, and the rest of the run is never sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Layouts" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[0]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", null);
      yield* sync.sync;
      const timerAfterSkip = ev.timer;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      return { timerAfterSkip, status: (yield* sync.status).timer, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    timerAfterSkip: null,
    status: { _tag: "Idle" },
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "dirty" }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("deleting a task takes its time back from Everhour", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      yield* sync.sync;
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 0 }]);
});

test("time tracked while disconnected is sent after reconnecting, what was sent is not; an import counts as booked", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      yield* sync.disconnect;
      yield* entry("e2", "a", `${DAY}T10:00`, `${DAY}T10:15`);
      yield* sync.sync;
      yield* sync.connect(KEY);
      yield* sync.sync;
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.exportSnapshot, { dryRun: false });
      // After an import the app reloads (a new guard); a change to an imported day sends only the change.
      yield* Ref.set((yield* StorageGuard).replaced, false);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE time_entries SET ended_at_ms = ${ms(`${DAY}T10:20`)}, duration_ms = ${20 * 60_000} WHERE id = 'e2'`;
      yield* sql`INSERT INTO everhour_bookings (task_id, day, state) VALUES ('a', ${DAY}, 'dirty')
                 ON CONFLICT (task_id, day) DO UPDATE SET state = 'dirty'`;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: DAY, seconds: 900 },
    { call: "add", task: "ev:241", day: DAY, seconds: 300 },
  ]);
});

test("pausing while Everhour's timer is being started stops it, and linday's timer stays paused", async () => {
  const ev = everhour();
  const running = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:05`);
        yield* exec({ _tag: "Pause", taskId: "a" });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id FROM tasks WHERE running_since_ms IS NOT NULL`;
    }),
  );
  expect(running).toEqual([]);
  expect(ev.timer).toBe(null);
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 60 }]);
});

test("moving a running timer's start goes to Everhour at once, and nothing more when it stops", async () => {
  const ev = everhour();
  const steps = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      // Everhour's timer starts 20 seconds later: the minute before it is
      // linday's to send, the 20 seconds are in the timer's rounded-up run.
      yield* at(`${DAY}T09:00:20`);
      yield* sync.sync;
      yield* at(`${DAY}T09:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      yield* sync.sync;
      const earlier = timesheet(ev);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:30`) });
      yield* sync.sync;
      const later = timesheet(ev);
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      return { earlier, later, bookings: yield* bookings };
    }),
  );
  expect(steps).toEqual({
    earlier: [{ task: "ev:241", day: DAY, seconds: 3_600 }],
    later: [{ task: "ev:241", day: DAY, seconds: 1_800 }],
    bookings: [{ taskId: "a", day: DAY, bookedS: 3_600, state: "synced" }],
  });
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 3_600 },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_600 }]);
});

/** Today's time as the balance counts it, with linday's timer running since `since` (local time). */
const todayMinutes = Effect.fnUntraced(function* (since: string) {
  const now = yield* Clock.currentTimeMillis;
  return workedTodayMinutes(yield* (yield* Reads).balance, DAY, now - ms(since));
});

test("today's time counts a running timer's start moved earlier once, before and after its early part reached Everhour", async () => {
  const ev = everhour();
  const steps = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T05:00`, `${DAY}T08:00`);
      addInEverhour(ev, "ev:241", DAY, 3 * 3600, ms(`${DAY}T08:00`));
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:00:05`);
      yield* sync.sync;
      // Moved 27 minutes before Everhour's timer: Everhour holds none of it yet.
      yield* at(`${DAY}T09:00:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:33`) });
      const moved = yield* todayMinutes(`${DAY}T08:33`);
      yield* at(`${DAY}T09:00:18`);
      yield* sync.sync;
      yield* at(`${DAY}T09:01:30`);
      const booked = yield* todayMinutes(`${DAY}T08:33`);
      // Moved after Everhour's start: the early part is taken back.
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T09:10`) });
      yield* sync.sync;
      const later = yield* todayMinutes(`${DAY}T09:10`);
      return { moved, booked, later, total: yield* dayTotals };
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_620 },
    { call: "set", task: "ev:241", day: DAY, seconds: 3 * 3600 },
  ]);
  // 3h closed, plus 27m of the run; then Everhour's 3h 27m plus the minute only its timer holds; then 3h plus 10m.
  expect({ ...steps, total: steps.total.find((row) => row.day === DAY) }).toEqual({
    moved: 180 + 27,
    booked: 207 + 1,
    later: 180 + 10,
    total: { day: DAY, seconds: 3 * 3600 },
  });
});

test("an early part sent while reading Everhour's totals fails still counts once: the day's total holds it at once", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T05:00`, `${DAY}T08:00`);
      addInEverhour(ev, "ev:241", DAY, 3 * 3600, ms(`${DAY}T08:00`));
      const sync = yield* connect;
      yield* sync.sync;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:00:05`);
      yield* sync.sync;
      yield* at(`${DAY}T09:00:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:33`) });
      // Everhour cannot be reached right after it took the early part.
      ev.duringAdd = Effect.sync(() => {
        ev.down = true;
      });
      yield* at(`${DAY}T09:00:18`);
      yield* sync.sync;
      yield* at(`${DAY}T09:01:30`);
      return yield* todayMinutes(`${DAY}T08:33`);
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_620 },
  ]);
  expect(result).toBe(207 + 1);
});

test("a timer stopped in Everhour after its start was moved stops linday's too", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      yield* sync.sync;
      stopTimer(ev, ms(`${DAY}T09:25`));
      yield* at(`${DAY}T09:26`);
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`,
        entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries`,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: null }],
    entries: [{ startedAtMs: ms(`${DAY}T08:00`), endedAtMs: ms(`${DAY}T09:25`) }],
  });
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 5_100 }]);
});

test("a start moved before Everhour's timer started still starts it, and the time before goes at once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:05`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:30`) });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 2_100 },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_600 }]);
});

test("moving the start while Everhour's timer is being started keeps it running", async () => {
  const ev = everhour();
  const running = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:05`);
        yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      return ev.timer?.taskId;
    }),
  );
  expect(running).toBe("ev:241");
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 3_600 },
  ]);
});

test("a timer started in Everhour while linday's already runs on the task: the time before goes at once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      // No Everhour task yet: linday's timer runs alone.
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      yield* sync.chooseTask("m", TASKS[2]!);
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:15`));
      yield* at(`${DAY}T09:16`);
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "m" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:ops7", day: DAY, seconds: 900 }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("switching tasks while Everhour's timer is being started books the first run once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "WEB-24");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:20`);
        yield* exec({ _tag: "Start", taskId: "b" });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      yield* sync.sync;
      yield* at(`${DAY}T09:30:20`);
      yield* exec({ _tag: "Pause", taskId: "b" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:24", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 60 },
    { task: "ev:24", day: DAY, seconds: 1_800 },
  ]);
});

test("disconnecting stops Everhour's timer; after reconnecting, only the time since is sent", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.disconnect;
      const stoppedAtDisconnect = ev.timer === null;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.connect(KEY);
      yield* sync.sync;
      expect(stoppedAtDisconnect).toBe(true);
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_600 }]);
});

test("the status tells what Everhour's timer does for linday's: starting, running since Everhour's start, stopping, linday only", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      const timer = Effect.map(sync.status, (status) => status.timer);
      const idle = yield* timer;
      yield* exec({ _tag: "Start", taskId: "a" });
      const starting = yield* timer;
      // Everhour's timer starts three minutes after linday's.
      yield* at(`${DAY}T09:03`);
      yield* sync.sync;
      const running = yield* timer;
      ev.down = true;
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      const stopping = yield* timer;
      ev.down = false;
      yield* sync.sync;
      const stopped = yield* timer;
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      const unmatched = yield* timer;
      yield* sync.chooseTask("m", null);
      const skipped = yield* timer;
      return { idle, starting, running, stopping, stopped, unmatched, skipped };
    }),
  );
  expect(result).toEqual({
    idle: { _tag: "Idle" },
    starting: { _tag: "Starting", taskId: "a", title: "Issue WEB-241" },
    running: {
      _tag: "Running",
      taskId: "a",
      title: "Issue WEB-241",
      everhourTaskName: "Dark mode toggle [WEB-241]",
      sinceMs: ms(`${DAY}T09:03`),
      day: DAY,
    },
    stopping: { _tag: "Stopping" },
    stopped: { _tag: "Idle" },
    unmatched: { _tag: "LindayOnly", taskId: "m", title: "Team meeting", why: "unmatched" },
    skipped: { _tag: "LindayOnly", taskId: "m", title: "Team meeting", why: "skipped" },
  });
});

test("the status counts what waits while Everhour is down: time to add and to take back, on tasks with an Everhour task only", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      const sync = yield* connect;
      yield* sync.chooseTask("p", null);
      yield* entry("e0", "a", "2026-11-11T10:00", "2026-11-11T10:10");
      yield* sync.sync;
      const waiting = Effect.map(sync.status, ({ reachable, toSendS }) => ({ reachable, toSendS }));
      const sent = yield* waiting;

      ev.down = true;
      yield* exec({ _tag: "DeleteTimeEntry", entryId: "e0" });
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* entry("e2", "m", `${DAY}T11:00`, `${DAY}T11:45`);
      yield* entry("e3", "p", `${DAY}T11:45`, `${DAY}T12:00`);
      yield* sync.sync;
      const whileDown = yield* waiting;

      ev.down = false;
      yield* sync.sync;
      return { sent, whileDown, back: yield* waiting };
    }),
  );
  expect(result).toEqual({
    sent: { reachable: true, toSendS: 0 },
    whileDown: { reachable: false, toSendS: 600 + 1_500 },
    back: { reachable: true, toSendS: 0 },
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: "2026-11-11", seconds: 600 },
    { call: "set", task: "ev:241", day: "2026-11-11", seconds: 0 },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
  ]);
});

test("a refused key is a problem, not Everhour being unreachable", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const sync = yield* connect;
      ev.revoked = true;
      yield* sync.sync;
      return {
        reachable: (yield* sync.status).reachable,
        lastError: Option.map(yield* sync.connection, (c) => c.lastError),
      };
    }),
  );
  expect(result).toEqual({ reachable: true, lastError: Option.some("Everhour did not accept the API key.") });
});

test("the status lists Everhour's totals of the week from Monday, other tasks' time included, and flags the days that need the user", async () => {
  const ev = everhour();
  ev.lockedDays = ["2026-11-10"];
  const result = await run(
    ev,
    Effect.gen(function* () {
      // A Thursday.
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      const before = ms(`${DAY}T08:00`);
      addInEverhour(ev, "ev:241", "2026-11-08", 7_200, before);
      addInEverhour(ev, "ev:241", "2026-11-09", 3_600, before);
      addInEverhour(ev, "ev:ops7", "2026-11-09", 1_800, before);
      yield* entry("e1", "a", "2026-11-10T10:00", "2026-11-10T10:30");
      yield* entry("e2", "m", `${DAY}T10:00`, `${DAY}T10:45`);
      yield* sync.sync;
      yield* sync.sync;
      return (yield* sync.status).week;
    }),
  );
  expect(result).toEqual([
    { day: "2026-11-09", seconds: 5_400, flagged: false },
    { day: "2026-11-10", seconds: 0, flagged: true },
    { day: "2026-11-11", seconds: 0, flagged: false },
    { day: DAY, seconds: 0, flagged: true },
    { day: "2026-11-13", seconds: 0, flagged: false },
  ]);
});

const off = (sourceId: string, startDay: string, parts: Partial<TimeOffEntry> = {}): TimeOffEntry => ({
  sourceId,
  startDay,
  endDay: startDay,
  portion: "full",
  minutes: null,
  weekends: "skip",
  kind: "Vacation",
  note: null,
  ...parts,
});

/** linday's time off: which entry, when and how much. */
const savedTimeOff = Effect.gen(function* () {
  return (yield* (yield* Reads).timeOff).map((t) => `${t.source}:${t.sourceId} ${t.startDay} ${t.portion}`);
});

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

test("reading history for an account that may not read time off still fills the day totals", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-05-04", 3_600, ms("2026-05-04T18:00"));
      const sync = yield* connect;
      ev.timeOffFails = "forbidden";
      const read = yield* sync.readHistory("2026-05-01", "2026-05-31");
      return { read, may: (yield* dayTotals).filter((row) => row.day.startsWith("2026-05") && row.seconds > 0) };
    }),
  );
  expect(result).toEqual({ read: { days: 31 }, may: [{ day: "2026-05-04", seconds: 3_600 }] });
});

test("disconnecting removes Everhour's time off and leaves another source's; reconnecting reads it again at once", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      ev.timeOff = [off("1", "2026-11-27")];
      yield* exec({ _tag: "ReplaceTimeOff", source: "calendar", from: "2026-11-01", to: "2026-11-30", entries: [off("1", "2026-11-20")] });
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

const dayTotals = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ day: string; seconds: number }>`SELECT day, seconds FROM everhour_days ORDER BY day`;
});

test("the pull keeps Everhour's total of each day it read, time on tasks linday has none for included, and 0 on a day without time", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-11-10", 3 * 3600, ms("2026-11-10T18:00"));
      addInEverhour(ev, "ev:elsewhere", "2026-11-10", 3600, ms("2026-11-10T18:00"));
      // Outside the 14 days the pull reads.
      addInEverhour(ev, "ev:241", "2026-10-29", 3600, ms("2026-10-29T18:00"));
      const sync = yield* connect;
      yield* sync.sync;
      return yield* dayTotals;
    }),
  );
  expect(result.length).toBe(14);
  expect([result[0], result.find((row) => row.day === "2026-11-10"), result.find((row) => row.day === "2026-11-11")]).toEqual([
    { day: "2026-10-30", seconds: 0 },
    { day: "2026-11-10", seconds: 4 * 3600 },
    { day: "2026-11-11", seconds: 0 },
  ]);
});

test("reading history fills Everhour's day totals and time off a month at a time, and only the user's own days", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-05-04", 2 * 3600, ms("2026-05-04T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-06-30", 3600, ms("2026-06-30T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-07-01", 1800, ms("2026-07-01T18:00"));
      ev.timeOff = [off("summer", "2026-06-29", { endDay: "2026-07-03" })];
      const sync = yield* connect;
      ev.timeOffAsked = [];
      const read = yield* sync.readHistory("2026-05-04", "2026-07-02");
      const totals = yield* dayTotals;
      return { read, totals, timeOff: yield* savedTimeOff };
    }),
  );
  const history = result.totals.filter((row) => row.day < "2026-07-03");
  expect({
    read: result.read,
    days: history.length,
    nonZero: history.filter((row) => row.seconds > 0),
    asked: ev.timeOffAsked.slice(0, 3),
    timeOff: result.timeOff,
  }).toEqual({
    read: { days: 60 },
    days: 60,
    nonZero: [
      { day: "2026-05-04", seconds: 7200 },
      { day: "2026-06-30", seconds: 3600 },
      { day: "2026-07-01", seconds: 1800 },
    ],
    asked: [
      { from: "2026-05-04", to: "2026-05-31" },
      { from: "2026-06-01", to: "2026-06-30" },
      { from: "2026-07-01", to: "2026-07-02" },
    ],
    // The entry crossing a month's end is the same one in both months.
    timeOff: ["everhour:summer 2026-06-29 full"],
  });
});

test("a history read that fails writes nothing of that month, and one without a connection asks for none", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      const sync = yield* EverhourSync;
      const unconnected = yield* Effect.flip(sync.readHistory("2026-05-01", "2026-05-31"));
      yield* sync.connect(KEY);
      addInEverhour(ev, "ev:241", "2026-05-04", 3600, ms("2026-05-04T18:00"));
      ev.timeOffFails = "unavailable";
      const failed = yield* Effect.flip(sync.readHistory("2026-05-01", "2026-05-31"));
      const totals = yield* dayTotals;
      return {
        unconnected: unconnected.message,
        failed: failed._tag,
        may: totals.filter((row) => row.day.startsWith("2026-05")),
      };
    }),
  );
  expect(result).toEqual({ unconnected: "Everhour is not connected.", failed: "EverhourError", may: [] });
});

test("a range is cut at the end of each month", () => {
  expect([monthsOf("2026-01-30", "2026-03-01"), monthsOf("2026-05-04", "2026-05-04"), monthsOf("2026-05-05", "2026-05-04")]).toEqual([
    [
      { from: "2026-01-30", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-02-28" },
      { from: "2026-03-01", to: "2026-03-01" },
    ],
    [{ from: "2026-05-04", to: "2026-05-04" }],
    [],
  ]);
});

test("work outside the list gets only the Everhour time linday holds nowhere else that day", () => {
  // Layouts is listed: 3h booked by linday, 30m more in Everhour. "a" booked 1h to
  // ev:old before it moved to another Everhour task. Planning was booked in Everhour only.
  const day = (taskId: string, seconds: number) => ({ taskId, day: DAY, seconds });
  const shares = outsideShares(
    [day("ev:layouts", 12_600), day("ev:planning", 7_200), day("ev:old", 3_600), day("ev:noise", 30)],
    new Map([["ev:layouts", [{ taskId: "layouts", presence: "listed" as const }]]]),
    [
      { taskId: "layouts", day: DAY, bookedS: 10_800 },
      { taskId: "a", day: DAY, bookedS: 3_600 },
    ],
  );
  expect(shares).toEqual(
    new Map([
      [`ev:planning|${DAY}`, 7_200],
      [`ev:old|${DAY}`, 0],
      [`ev:noise|${DAY}`, 0],
    ]),
  );
});

const boardTitles = Effect.fnUntraced(function* (day: string) {
  return (yield* (yield* Reads).board(day)).map((item) => item.task.title);
});

test("time booked in Everhour on work outside the list shows on its day only: not in the backlog, not carried over", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3.5 * 3600, ms(`${DAY}T12:00`));
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const tasks = yield* sql`SELECT id, title, presence FROM tasks ORDER BY id`;
      const entries = yield* entriesOf("everhour:ev:web2");
      const board = yield* boardTitles(DAY);
      yield* at(`${NEXT}T08:00`);
      yield* exec({ _tag: "DayChange" });
      // Unfinished and on no later day, it would be backlog work if it were listed.
      const backlog = (yield* (yield* Reads).backlog(NEXT)).map((task) => task.title);
      return { tasks, entries, board, backlog, nextDay: yield* boardTitles(NEXT), elsewhere: (yield* sync.attention).elsewhere };
    }),
  );
  expect(result).toEqual({
    tasks: [
      { id: "a", title: "Issue WEB-241", presence: "listed" },
      { id: "everhour:ev:web2", title: "Planning [WEB-2]", presence: "booked" },
    ],
    entries: [{ id: `everhour:everhour:ev:web2:${DAY}`, durationMs: 3.5 * 3_600_000, source: "integration" }],
    board: ["Planning [WEB-2]", "Issue WEB-241"],
    backlog: [],
    // The listed task is carried; the booked one stays on its day.
    nextDay: ["Issue WEB-241"],
    elsewhere: [],
  });
  // Nothing goes back to Everhour: the booked time is Everhour's own.
  expect(ev.calls).toEqual([]);
});

test("a booked task gives way once Linear lists its issue: Everhour's recent time and new time go to the listed task", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      // WEB-2 is assigned to the user and comes in from Linear.
      yield* linearTask("t1", "WEB-2");
      addInEverhour(ev, "ev:web2", DAY, 1800, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        links: yield* sql`SELECT task_id, everhour_task_id, matched_by FROM everhour_task_links ORDER BY task_id`,
        listed: yield* entriesOf("t1"),
        booked: yield* entriesOf("everhour:ev:web2"),
      };
    }),
  );
  expect(result).toEqual({
    links: [{ taskId: "t1", everhourTaskId: "ev:web2", matchedBy: "key" }],
    listed: [{ id: `everhour:t1:${DAY}`, durationMs: 5_400_000, source: "integration" }],
    booked: [],
  });
  expect(ev.calls).toEqual([]);
});

/**
 * Linear as `LinearSync.follow` treats it: an issue asked for by its key that
 * Linear has (here WEB-2) comes in as a booked task, linked under its key.
 */
const fakeFollower = (asked: string[][]) =>
  Layer.effect(
    IssueFollower,
    Effect.gen(function* () {
      const commands = yield* Commands;
      const sql = yield* SqlClient.SqlClient;
      const linear = { _tag: "Integration", integrationId: "linear" } as const;
      return IssueFollower.of({
        follow: Effect.fn("fake.follow")(
          function* (identifiers: ReadonlyArray<string>) {
            asked.push([...identifiers]);
            if (!identifiers.includes("WEB-2")) return;
            yield* commands.execute({ _tag: "CreateTask", id: "linear:web2", title: "Planning", presence: "booked" }, linear);
            yield* sql`INSERT INTO integration_task_links (integration_id, task_id, external_id, remote, state)
                       VALUES ('linear', 'linear:web2', 'issue-web2', '{"identifier":"WEB-2"}', 'linked')
                       ON CONFLICT DO NOTHING`;
          },
          Effect.orDie,
        ),
      });
    }),
  );

test("time on an issue outside the list lands on the Linear issue, taken in by its key as a booked task", async () => {
  const ev = everhour();
  const asked: string[][] = [];
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3.5 * 3600, ms(`${DAY}T12:00`));
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      // An Everhour task without a key: nothing to ask Linear for.
      addInEverhour(ev, "ev:internal", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        tasks: yield* sql`SELECT id, title, presence FROM tasks ORDER BY id`,
        links: yield* sql`SELECT task_id, everhour_task_id, matched_by FROM everhour_task_links ORDER BY task_id`,
        entries: yield* entriesOf("linear:web2"),
      };
    }),
    keychain,
    fakeFollower(asked),
  );
  expect(result).toEqual({
    tasks: [
      { id: "a", title: "Issue WEB-241", presence: "listed" },
      { id: "everhour:ev:internal", title: "ev:internal", presence: "booked" },
      { id: "linear:web2", title: "Planning", presence: "booked" },
    ],
    links: [
      { taskId: "a", everhourTaskId: "ev:241", matchedBy: "key" },
      { taskId: "everhour:ev:internal", everhourTaskId: "ev:internal", matchedBy: "picked" },
      { taskId: "linear:web2", everhourTaskId: "ev:web2", matchedBy: "key" },
    ],
    entries: [{ id: `everhour:linear:web2:${DAY}`, durationMs: 3.5 * 3_600_000, source: "integration" }],
  });
  // Asked once: after that WEB-2 has its task, and WEB-241 never needed asking.
  expect(asked).toEqual([["WEB-2"]]);
});

test("time a task booked before it moved to another Everhour task is not taken in again as work outside the list", async () => {
  const ev = everhour();
  const asked: string[][] = [];
  const tasks = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Sprint planning" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[3]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id, presence FROM tasks ORDER BY id`;
    }),
    keychain,
    fakeFollower(asked),
  );
  // Everhour holds the first half hour on WEB-2, and it is linday's own: no booked WEB-2, and Linear is not asked.
  expect(timesheet(ev)).toEqual([
    { task: "ev:web2", day: DAY, seconds: 1_800 },
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
  ]);
  expect({ tasks, asked }).toEqual({ tasks: [{ id: "a", presence: "listed" }], asked: [] });
});

// ---- reconnects, other accounts, remapped tasks, uncertain writes -----------

const FRIDAY = "2026-11-13";
const MONDAY = "2026-11-16";
const OTHER_KEY = "everhour_other_key";
const OTHER = 8;

test("time tracked while disconnected on a day that had nothing booked yet is sent after reconnecting", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${FRIDAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${FRIDAY}T09:00`, `${FRIDAY}T09:30`);
      yield* sync.sync;
      yield* sync.disconnect;
      yield* at(`${MONDAY}T12:00`);
      yield* entry("e2", "a", `${MONDAY}T09:00`, `${MONDAY}T09:45`);
      yield* sync.connect(KEY);
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: FRIDAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: MONDAY, seconds: 2_700 },
  ]);
});

test("another Everhour account starts clean only when the user agrees: nothing of the first account's is sent, kept or counted", async () => {
  const ev = everhour();
  ev.users[OTHER_KEY] = { id: OTHER, name: "Other User", teamName: "Acme" };
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:241", "2026-10-05", 3_600, ms("2026-10-05T18:00"));
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T08:00`));
      yield* sync.readHistory("2026-10-01", "2026-10-31");
      yield* sync.sync;
      // A correction whose answer is lost, still to be looked up when the account goes.
      ev.loseAnswer = ["addTime"];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* sync.disconnect;

      const refused = yield* Effect.flip(sync.connect(OTHER_KEY));
      const unchanged = { connection: yield* sync.connection, totals: (yield* dayTotals).filter((r) => r.seconds > 0) };
      yield* sync.connect(OTHER_KEY, { startClean: true });
      const cleaned = yield* entriesOf("a");
      yield* sync.sync;
      // The second account's own time from here on is sent to it.
      yield* entry("e2", "a", `${DAY}T10:30`, `${DAY}T10:40`);
      yield* sync.sync;
      return {
        refused: { tag: refused._tag, message: refused.message },
        unchanged: { connected: Option.isSome(unchanged.connection), totals: unchanged.totals },
        cleaned,
        after: {
          user: Option.map(yield* sync.connection, (c) => c.userName),
          totals: (yield* dayTotals).filter((row) => row.seconds > 0),
          entries: yield* entriesOf("a"),
          bookings: yield* bookings,
        },
      };
    }),
  );
  expect(result).toEqual({
    refused: {
      tag: "EverhourOtherAccount",
      message:
        "This key belongs to Other User (Acme), but Linday holds the Everhour data of Test User (Acme). Connecting starts clean: Linday forgets which Everhour task 1 task books to, what it booked on 0 days, 1 day with changes not sent yet (they are sent to neither account), and Everhour's totals of 43 days in your balance. Nothing changes in Everhour, and the time you tracked so far is not sent to Other User.",
    },
    unchanged: { connected: false, totals: [{ day: "2026-10-05", seconds: 3_600 }, { day: DAY, seconds: 600 }] },
    // The first account's time pulled into linday goes with it.
    cleaned: [{ id: "e1", durationMs: 1_500_000, source: "manual" }],
    after: {
      user: Option.some("Other User"),
      totals: [{ day: DAY, seconds: 600 }],
      entries: [
        { id: "e1", durationMs: 1_500_000, source: "manual" },
        { id: "e2", durationMs: 600_000, source: "manual" },
      ],
      bookings: [{ taskId: "a", day: DAY, bookedS: 2_100, state: "synced" }],
    },
  });
  // The second account got only the time tracked after it was connected.
  expect(ev.records.filter((r) => r.userId === OTHER).map((r) => ({ task: r.taskId, day: r.day, seconds: r.seconds }))).toEqual([
    { task: "ev:241", day: DAY, seconds: 600 },
  ]);
});

test("time taken back after a task moved to another Everhour task comes off where it was booked; new time goes to the new one", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-11-05T09:00", "2026-11-05T10:00");
      yield* sync.sync;
      addInEverhour(ev, "ev:ops7", "2026-11-05", 7_200, ms("2026-11-05T18:00"));
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Interval", startedAtMs: ms("2026-11-05T09:00"), endedAtMs: ms("2026-11-05T09:30") } });
      yield* entry("e2", "a", `${DAY}T09:00`, `${DAY}T09:20`);
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: "2026-11-05", seconds: 3_600 },
    { call: "set", task: "ev:241", day: "2026-11-05", seconds: 1_800 },
    { call: "add", task: "ev:ops7", day: DAY, seconds: 1_200 },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: "2026-11-05", seconds: 1_800 },
    { task: "ev:ops7", day: "2026-11-05", seconds: 7_200 },
    { task: "ev:ops7", day: DAY, seconds: 1_200 },
  ]);
});

test("time counted as booked at the first connection is taken back from the Everhour task it booked to then, not the one chosen later", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", "2026-11-05T09:00", "2026-11-05T10:00");
      // Tracked before linday was connected, so already in Everhour, where linday matches it by key.
      addInEverhour(ev, "ev:241", "2026-11-05", 3_600, ms("2026-11-05T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-11-05", 7_200, ms("2026-11-05T18:00"));
      const sync = yield* connect;
      yield* entry("e2", "a", `${DAY}T09:00`, `${DAY}T09:20`);
      yield* sync.sync;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({ _tag: "DeleteTimeEntry", entryId: "e1" });
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: "2026-11-05", seconds: 0 },
    { task: "ev:ops7", day: "2026-11-05", seconds: 7_200 },
    { task: "ev:241", day: DAY, seconds: 1_200 },
  ]);
});

test("time to take back that was booked to two Everhour tasks comes off both, each its own part", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T07:00`, `${DAY}T07:30`);
      yield* sync.sync;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* entry("e2", "a", `${DAY}T08:00`, `${DAY}T08:20`);
      yield* sync.sync;
      // Others' time on the new Everhour task stays where it is.
      addInEverhour(ev, "ev:ops7", DAY, 900, ms(`${DAY}T08:30`));
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
      return (yield* bookings).filter((row) => row.taskId === "a");
    }),
  );
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 0 },
    { task: "ev:ops7", day: DAY, seconds: 900 },
  ]);
  expect(result).toEqual([{ taskId: "a", day: DAY, bookedS: 0, state: "synced" }]);
});

test("a lost answer that the record's history cannot settle is not sent again: the user checks the day", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.loseAnswer = ["addTime"];
      ev.dropHistory = true;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
      // A later change on the day does not send it either.
      yield* exec({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:26`) } });
      yield* sync.syncAll;
      const asked = (yield* sync.attention).refused.map((day) => ({ day: day.day, note: day.note, retryAtMs: day.retryAtMs }));
      // The user finds the 25 minutes in Everhour: Leave it. The next change sends only itself.
      yield* sync.resolve("a", DAY, "accept");
      yield* exec({ _tag: "EditTimeEntry", entryId: "e1", time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:36`) } });
      ev.dropHistory = false;
      yield* sync.sync;
      // Everhour's time shown meanwhile beyond linday's share goes again, which the next sync compares.
      yield* sync.sync;
      return { asked, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    asked: [
      {
        day: DAY,
        note: "Linday cannot tell whether Everhour got its last change of this day (+25 min). Check the day in Everhour: if the change is there, choose Leave it; if not, Try again.",
        retryAtMs: null,
      },
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 2_160, state: "synced" }],
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
  ]);
});

test("a lost change the user did not find in Everhour is sent again on Try again, once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e0", "a", `${DAY}T09:00`, `${DAY}T09:10`);
      yield* sync.sync;
      ev.loseRequest = ["addTime"];
      ev.dropHistory = true;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* sync.sync;
      const asked = (yield* sync.attention).refused.length;
      yield* sync.resolve("a", DAY, "retry");
      yield* sync.sync;
      yield* sync.sync;
      expect(asked).toBe(1);
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
  ]);
});

test("a correction lost on its way is sent again, also when the user added as much by hand just before", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:241", DAY, 1_500, ms(`${DAY}T10:58`));
      ev.loseRequest = ["addTime"];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_000 }]);
});

test("disconnecting while Everhour's timer cannot be stopped changes nothing; once it can, the timer stops", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      ev.down = true;
      const first = Exit.isFailure(yield* Effect.exit(sync.disconnect));
      const connected = Option.isSome(yield* sync.connection);
      ev.down = false;
      yield* at(`${DAY}T09:40`);
      yield* sync.disconnect;
      return { first, connected, running: ev.timer !== null };
    }),
  );
  expect(result).toEqual({ first: true, connected: true, running: false });
});

test("time pulled from Everhour is Everhour's: the user cannot edit or delete it, deleting its task takes back only linday's own", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const commands = yield* Commands;
      const pulled = `everhour:a:${DAY}`;
      const refused = [
        yield* Effect.flip(commands.execute({ _tag: "DeleteTimeEntry", entryId: pulled })),
        yield* Effect.flip(
          commands.execute({ _tag: "EditTimeEntry", entryId: pulled, time: { _tag: "Duration", durationMs: 60_000 } }),
        ),
      ].map((error) => error.reason);
      const kept = yield* entriesOf("a");
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
      return { refused, kept, after: yield* entriesOf("a") };
    }),
  );
  const owned = { _tag: "OwnedByIntegration", target: { _tag: "Entry", entryId: `everhour:a:${DAY}` }, integrationId: "everhour" };
  expect(result).toEqual({
    refused: [owned, owned],
    kept: [
      { id: "e1", durationMs: 1_800_000, source: "manual" },
      { id: `everhour:a:${DAY}`, durationMs: 900_000, source: "integration" },
    ],
    after: [],
  });
  // linday took back its own 30 minutes; the 15 added in Everhour stay there.
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 900 }]);
});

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

test("disconnecting anyway leaves Everhour's timer running there and forgets linday's run", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      ev.down = true;
      const refused = yield* Effect.flip(sync.disconnect);
      yield* sync.disconnectAnyway;
      const sql = yield* SqlClient.SqlClient;
      return {
        refused: refused.message,
        connected: Option.isSome(yield* sync.connection),
        runs: (yield* sql`SELECT id FROM everhour_timer_runs`).length,
      };
    }),
  );
  expect(result).toEqual({
    refused:
      "Everhour's timer could not be stopped, so Everhour stays connected. (Everhour is not available (503).) Try again once Everhour can be reached, or disconnect anyway and stop the timer in Everhour yourself.",
    connected: false,
    runs: 0,
  });
  expect(ev.timer?.taskId).toBe("ev:241");
});

/** The schema of the release before 0011, which the owner's data was written under. */
const before0011: Migrator.Loader = Effect.map(migrations, (all) => all.filter(([id]) => id <= 10));

test("upgrading a connected app with bookings sent sends, takes back and changes nothing, and the account is the same", async () => {
  const ev = everhour();
  // Everhour as the owner left it: linday's bookings, time added there, a locked day.
  book(ev, "ev:241", "2026-11-05", 3_600, "ADD", ms("2026-11-05T18:00"));
  book(ev, "ev:241", DAY, 1_800, "TIMER", ms(`${DAY}T09:30`));
  book(ev, "ev:241", DAY, 900, "ADD", ms(`${DAY}T10:00`));
  book(ev, "ev:241", "2026-11-11", 600, "ADD", ms("2026-11-11T18:00"));
  book(ev, "ev:ops7", "2026-11-10", 1_200, "ADD", ms("2026-11-10T18:00"));
  // A correction sent just before the upgrade whose answer was lost: it arrived.
  book(ev, "ev:ops7", DAY, 600, "ADD", ms(`${DAY}T11:58`));
  book(ev, "ev:web2", DAY, 1_200, "ADD", ms(`${DAY}T08:00`));
  ev.lockedDays = ["2026-11-11"];

  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const sql = yield* SqlClient.SqlClient;
      const task = (id: string, title: string, presence: "listed" | "booked" = "listed") =>
        sql`INSERT INTO tasks ${sql.insert({ id, title, position: 1000, status: presence === "booked" ? "done" : "started", ...(presence === "booked" ? { doneAtMs: ms("2026-11-01T09:00"), doneDay: "2026-11-01" } : {}), createdAtMs: ms("2026-11-01T09:00"), updatedAtMs: ms("2026-11-01T09:00"), presence })}`;
      const own = (id: string, taskId: string, from: string, to: string) =>
        sql`INSERT INTO time_entries ${sql.insert({ id, taskId, day: from.slice(0, 10), startedAtMs: ms(from), endedAtMs: ms(to), durationMs: ms(to) - ms(from), source: "manual" })}`;
      const pulled = (taskId: string, day: string, seconds: number) =>
        sql`INSERT INTO time_entries ${sql.insert({ id: `everhour:${taskId}:${day}`, taskId, day, durationMs: seconds * 1000, source: "integration" })}`;
      yield* task("a", "Issue WEB-241");
      yield* task("b", "Standup notes");
      yield* task("everhour:ev:web2", "Planning [WEB-2]", "booked");
      yield* sql`INSERT INTO integration_task_links (integration_id, task_id, external_id, remote, state)
                 VALUES ('linear', 'a', 'issue-WEB-241', '{"identifier":"WEB-241"}', 'linked')`;
      yield* own("e1", "a", "2026-11-05T09:00", "2026-11-05T10:00");
      yield* own("e2", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* own("e3", "a", "2026-11-11T09:00", "2026-11-11T09:20");
      yield* own("e4", "b", "2026-11-10T09:00", "2026-11-10T09:20");
      yield* own("e5", "b", `${DAY}T11:00`, `${DAY}T11:10`);
      yield* pulled("a", DAY, 900);
      yield* pulled("everhour:ev:web2", DAY, 1_200);
      yield* sql`INSERT INTO integration_connections (integration_id, settings, last_sync_at_ms)
                 VALUES ('everhour', '{"userId":7,"userName":"Test User","teamName":"Acme"}', ${ms(`${DAY}T11:59`)})`;
      yield* sql`INSERT INTO integration_secrets (integration_id, scheme, secret)
                 VALUES ('everhour', 'keychain', ${`sealed:${[...KEY].reverse().join("")}`})`;
      yield* sql`INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by) VALUES
                 ('a', 'ev:241', 'Dark mode toggle [WEB-241]', 'key'),
                 ('b', 'ev:ops7', 'Standup [OPS-7]', 'picked'),
                 ('everhour:ev:web2', 'ev:web2', 'Planning [WEB-2]', 'picked')`;
      yield* sql`INSERT INTO everhour_bookings (task_id, day, booked_s, state, version, note, refusals, retry_at_ms, pending_delta_s, pending_since) VALUES
                 ('a', '2026-11-05', 3600, 'synced', 2, NULL, 0, NULL, NULL, NULL),
                 ('a', ${DAY}, 1800, 'synced', 3, NULL, 0, NULL, NULL, NULL),
                 ('a', '2026-11-11', 600, 'refused', 2, 'Everhour has locked this day: locked (completed_task)', 1, ${ms(`${DAY}T13:00`)}, NULL, NULL),
                 ('b', '2026-11-10', 1200, 'synced', 1, NULL, 0, NULL, NULL, NULL),
                 ('b', ${DAY}, 0, 'dirty', 1, NULL, 0, NULL, 600, ${everhourStamp(ms(`${DAY}T11:53`))})`;
      yield* sql`INSERT INTO everhour_records (everhour_task_id, everhour_task_name, day, seconds) VALUES
                 ('ev:241', 'Dark mode toggle [WEB-241]', '2026-11-05', 3600),
                 ('ev:241', 'Dark mode toggle [WEB-241]', ${DAY}, 2700),
                 ('ev:241', 'Dark mode toggle [WEB-241]', '2026-11-11', 600),
                 ('ev:ops7', 'Standup [OPS-7]', '2026-11-10', 1200),
                 ('ev:web2', 'Planning [WEB-2]', ${DAY}, 1200)`;
      yield* sql`INSERT INTO everhour_days (day, seconds) VALUES ('2026-10-05', 3600), ('2026-11-05', 3600),
                 ('2026-11-10', 1200), ('2026-11-11', 600), (${DAY}, 3900)`;
      const state = Effect.gen(function* () {
        return {
          entries: yield* sql`SELECT id, task_id, day, duration_ms, source FROM time_entries ORDER BY id`,
          links: yield* sql`SELECT * FROM everhour_task_links ORDER BY task_id`,
          bookings: yield* sql`SELECT task_id, day, booked_s, state, note, refusals, retry_at_ms FROM everhour_bookings ORDER BY task_id, day`,
          days: yield* sql`SELECT * FROM everhour_days ORDER BY day`,
        };
      });
      const before = yield* state;

      yield* SqliteMigrator.run({ loader: migrations });
      const sync = yield* EverhourSync;
      yield* sync.sync;
      const upgraded = yield* state;
      const migrated = {
        account: yield* sql`SELECT * FROM everhour_account`,
        shares: yield* sql`SELECT * FROM everhour_booking_shares ORDER BY task_id, day`,
        lastError: Option.map(yield* sync.connection, (c) => c.lastError),
      };
      // The same account connects again without a question.
      yield* sync.disconnect;
      yield* sync.connect(KEY);
      yield* sync.sync;
      const reconnected = (yield* state).bookings;
      return { before, upgraded, migrated, reconnected };
    }),
    keychain,
    Layer.empty,
    before0011,
  );
  expect(ev.calls).toEqual([]);
  // Nothing changed, but for the lost correction, found in Everhour and counted as booked.
  const settledPending = (rows: ReadonlyArray<Record<string, unknown>>) =>
    rows.map((row) => (row.taskId === "b" && row.day === DAY ? { ...row, bookedS: 600, state: "synced" } : row));
  // The pull reads Everhour's totals as before: the lost correction is in today's, days without time read as 0.
  const read = (rows: ReadonlyArray<Record<string, unknown>>) =>
    rows.filter((row) => row.seconds !== 0).map((row) => (row.day === DAY ? { ...row, seconds: 4_500 } : row));
  expect({ ...result.upgraded, days: result.upgraded.days.filter((row) => row.seconds !== 0) }).toEqual({
    ...result.before,
    bookings: settledPending(result.before.bookings),
    days: read(result.before.days),
  });
  expect(result.reconnected).toEqual(settledPending(result.before.bookings));
  expect(result.migrated).toEqual({
    account: [{ id: 1, userId: 7, userName: "Test User", teamName: "Acme" }],
    shares: [
      { taskId: "a", day: "2026-11-05", everhourTaskId: "ev:241", bookedS: 3_600 },
      { taskId: "a", day: "2026-11-11", everhourTaskId: "ev:241", bookedS: 600 },
      { taskId: "a", day: DAY, everhourTaskId: "ev:241", bookedS: 1_800 },
      { taskId: "b", day: "2026-11-10", everhourTaskId: "ev:ops7", bookedS: 1_200 },
      { taskId: "b", day: DAY, everhourTaskId: "ev:ops7", bookedS: 600 },
    ],
    lastError: Option.some(null),
  });
});

test("a timer run whose record comes back without history is not sent again: the user checks the day", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      ev.dropHistory = true;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      const asked = (yield* sync.attention).refused.map((day) => day.note);
      yield* sync.resolve("a", DAY, "accept");
      // The run shown meanwhile as Everhour's own time goes, which the next sync compares.
      yield* sync.sync;
      yield* sync.sync;
      return { asked, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    asked: [
      "Linday could not read what Everhour's timer booked on this day. Check the day in Everhour: if the run is there, choose Leave it; if not, Try again.",
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "synced" }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});
