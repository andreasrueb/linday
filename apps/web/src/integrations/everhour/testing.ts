import type { Command, TimeOffEntry } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { IntegrationHooks, IssueFollower } from "@/data/integrations";
import { SecretVault } from "@/data/secrets";
import { migrations } from "@/data/migrations";
import { installedIntegrations } from "@/data/services";
import { setLocalTime, testLayer, type TestServices } from "@/data/testing";
import { EverhourApi, EverhourError, type EverhourKey, type TimeRecord } from "./EverhourApi";
import { EverhourSync } from "./EverhourSync";
import { everhourStamp, type EverhourTaskRef } from "./plan";

/*
 * The Everhour tests' harness: a fake Everhour account the tests change between
 * syncs, the sync on the in-memory database, and helpers to read what it wrote.
 */

export const KEY = "everhour_test_key";

const ME = 7;

export const DAY = "2026-11-12";

export const TASKS: EverhourTaskRef[] = [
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
  stallMe?: boolean;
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

export const everhour = (): Everhour => ({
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
export const book = (ev: Everhour, taskId: string, day: string, seconds: number, action: string, now: number, user = ME) => {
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
export const addInEverhour = (ev: Everhour, taskId: string, day: string, seconds: number, at: number) => {
  book(ev, taskId, day, seconds, "ADD", at);
};

/** A timer started in Everhour itself; a running one is stopped and booked first. */
export const startInEverhour = (ev: Everhour, taskId: string, day: string, at: number) => {
  stopTimer(ev, at);
  ev.timer = { taskId, day, startedMs: at };
};

/** Stops the timer and books the run to its start date, rounded up to whole minutes. */
export const stopTimer = (ev: Everhour, now: number) => {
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
        if (ev.stallMe) return yield* Effect.never;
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
export const keychain = SecretVault.keychain({
  encryptSecret: async (secret) => `sealed:${[...secret].reverse().join("")}`,
  decryptSecret: async (sealed) => [...sealed.slice("sealed:".length)].reverse().join(""),
});

export const run = <A, E>(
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

export const at = setLocalTime;

export const ms = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: "Europe/Zurich", adjustForTimeZone: true }));

export const exec = Effect.fnUntraced(function* (command: Command) {
  return yield* (yield* Commands).execute(command);
});

/** A task imported from Linear, as LinearSync links it. */
export const linearTask = Effect.fnUntraced(function* (id: string, key: string) {
  yield* exec({ _tag: "CreateTask", id, title: `Issue ${key}` });
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO integration_task_links (integration_id, task_id, external_id, remote, state)
             VALUES ('linear', ${id}, ${`issue-${key}`}, ${`{"identifier":"${key}"}`}, 'linked')`;
});

export const entry = (id: string, taskId: string, from: string, to: string) =>
  exec({ _tag: "AddTimeEntry", id, taskId, time: { _tag: "Interval", startedAtMs: ms(from), endedAtMs: ms(to) } });

export const connect = Effect.gen(function* () {
  const sync = yield* EverhourSync;
  yield* sync.connect(KEY);
  return sync;
});

/** Everhour's records as the user's timesheet shows them. */
export const timesheet = (ev: Everhour) => ev.records.map((r) => ({ task: r.taskId, day: r.day, seconds: r.seconds }));

/** A task's entries, linday's own and those pulled from Everhour. */
export const entriesOf = Effect.fnUntraced(function* (taskId: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT id, duration_ms, source FROM time_entries WHERE task_id = ${taskId} ORDER BY source = 'integration', id`;
});

export const bookings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT task_id, day, booked_s, state FROM everhour_bookings ORDER BY task_id, day`;
});

export const off = (sourceId: string, startDay: string, parts: Partial<TimeOffEntry> = {}): TimeOffEntry => ({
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
export const savedTimeOff = Effect.gen(function* () {
  return (yield* (yield* Reads).timeOff).map((t) => `${t.source}:${t.sourceId} ${t.startDay} ${t.portion}`);
});

export const dayTotals = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ day: string; seconds: number }>`SELECT day, seconds FROM everhour_days ORDER BY day`;
});

export const boardTitles = Effect.fnUntraced(function* (day: string) {
  return (yield* (yield* Reads).board(day)).map((item) => item.task.title);
});

/**
 * Linear as `LinearSync.follow` treats it: an issue asked for by its key that
 * Linear has (here WEB-2) comes in as a booked task, linked under its key.
 */
export const fakeFollower = (asked: string[][]) =>
  Layer.effect(
    IssueFollower,
    Effect.gen(function* () {
      const commands = yield* Commands;
      const sql = yield* SqlClient.SqlClient;
      const linear = { _tag: "Integration", integrationId: "linear" } as const;
      return IssueFollower.of({
        follow: Effect.fn("fake.follow")(function* (identifiers: ReadonlyArray<string>) {
          asked.push([...identifiers]);
          if (!identifiers.includes("WEB-2")) return;
          yield* commands.execute({ _tag: "CreateTask", id: "linear:web2", title: "Planning", presence: "booked" }, linear);
          yield* sql`INSERT INTO integration_task_links (integration_id, task_id, external_id, remote, state)
                       VALUES ('linear', 'linear:web2', 'issue-web2', '{"identifier":"WEB-2"}', 'linked')
                       ON CONFLICT DO NOTHING`;
        }, Effect.orDie),
      });
    }),
  );

export const FRIDAY = "2026-11-13";

export const MONDAY = "2026-11-16";

export const OTHER_KEY = "everhour_other_key";

export const OTHER = 8;

/** The schema of the release before 0011, which the owner's data was written under. */
export const before0011: Migrator.Loader = Effect.map(migrations, (all) => all.filter(([id]) => id <= 10));
