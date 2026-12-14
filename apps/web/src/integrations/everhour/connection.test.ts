import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin } from "@/data/Admin";
import { SecretVault } from "@/data/secrets";
import { StorageGuard } from "@/data/StorageGuard";
import { migrations } from "@/data/migrations";
import { EverhourSync } from "./EverhourSync";
import { everhourStamp } from "./plan";
import {
  addInEverhour,
  at,
  before0011,
  book,
  bookings,
  connect,
  DAY,
  dayTotals,
  entriesOf,
  entry,
  everhour,
  exec,
  FRIDAY,
  KEY,
  keychain,
  linearTask,
  MONDAY,
  ms,
  OTHER,
  OTHER_KEY,
  run,
  timesheet,
} from "./testing";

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
    unchanged: {
      connected: false,
      totals: [
        { day: "2026-10-05", seconds: 3_600 },
        { day: DAY, seconds: 600 },
      ],
    },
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
          bookings:
            yield* sql`SELECT task_id, day, booked_s, state, note, refusals, retry_at_ms FROM everhour_bookings ORDER BY task_id, day`,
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

test("fresh JSON restore keeps Everhour choices and Review history, with no key or duplicate booking", async () => {
  const ev = everhour();
  ev.users[OTHER_KEY] = { id: OTHER, name: "Other User", teamName: "Acme" };
  const json = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO everhour_days VALUES ('2025-05-01', 3600)`;
      yield* sql`INSERT INTO time_off VALUES ('everhour','leave','2025-05-02','2025-05-02','full',NULL,'skip','Leave',NULL)`;
      return (yield* (yield* Admin).exportJson).json;
    }),
  );
  expect(json.includes(KEY)).toBe(false);
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const admin = yield* Admin;
      const saved = yield* admin.parseSnapshot(json);
      yield* admin.importSnapshot(saved, { dryRun: true });
      expect((yield* admin.exportSnapshot).links?.everhour).toBe(undefined);
      yield* admin.importSnapshot(saved, { dryRun: false });
      yield* Ref.set((yield* StorageGuard).replaced, false);
      const sync = yield* EverhourSync;
      expect((yield* Effect.flip(sync.connect(OTHER_KEY)))._tag).toBe("EverhourOtherAccount");
      yield* sync.connect(KEY);
      yield* sync.sync;
      const restored = (yield* admin.exportSnapshot).links?.everhour;
      expect(restored?.shares).toEqual([{ taskId: "a", day: DAY, everhourTaskId: "ev:241", bookedS: 1800 }]);
      expect(restored?.records?.[0]?.seconds).toBe(1800);
      expect(restored?.choices[0]?.everhourTaskId).toBe("ev:241");
      expect(restored?.days.find((d) => d.day === "2025-05-01")?.seconds).toBe(3600);
      expect(restored?.timeOff[0]?.sourceId).toBe("leave");
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1800 }]);
});

test("a stalled Everhour verification releases the sync permit and allows retry", async () => {
  const ev = everhour();
  ev.stallMe = true;
  await run(
    ev,
    Effect.gen(function* () {
      const sync = yield* EverhourSync;
      const attempt = yield* Effect.forkChild(Effect.flip(sync.connect(KEY)));
      yield* TestClock.adjust("16 seconds");
      expect((yield* Fiber.join(attempt))._tag).toBe("EverhourError");
      expect(yield* sync.connection).toEqual(Option.none());
      ev.stallMe = false;
      yield* sync.connect(KEY);
      expect(Option.isSome(yield* sync.connection)).toBe(true);
    }),
  );
});
