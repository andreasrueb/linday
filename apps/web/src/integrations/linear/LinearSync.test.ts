import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Admin } from "@/data/Admin";
import { StorageGuard } from "@/data/StorageGuard";
import { Commands } from "@/data/Commands";
import { IntegrationHooks } from "@/data/integrations";
import { type SealedSecret, SecretUnavailable, SecretVault } from "@/data/secrets";
import { installedIntegrations } from "@/data/services";
import { setLocalTime, type TestServices, testLayer } from "@/data/testing";
import { LinearApi, LinearError, type LinearIssue, type LinearKey, type LinearStartedState } from "./LinearApi";
import { LinearSync } from "./LinearSync";

const KEY = "lin_api_test_key";
const ME = "user-me";

const S = {
  ready: { id: "eng-ready", name: "Ready", type: "unstarted" },
  dev: { id: "eng-dev", name: "In Progress", type: "started" },
  testing: { id: "eng-testing", name: "Testing", type: "started" },
} as const;

const STARTED_STATES: LinearStartedState[] = [
  { id: S.dev.id, teamId: "eng", name: S.dev.name, position: 1 },
  { id: S.testing.id, teamId: "eng", name: S.testing.name, position: 3 },
  { id: "web-dev", teamId: "web", name: "In Progress", position: 1 },
  { id: "web-testing", teamId: "web", name: "Testing", position: 3 },
];

const issue = (n: number, overrides: Partial<LinearIssue> = {}): LinearIssue => ({
  id: `issue-${n}`,
  identifier: `ENG-${n}`,
  url: `https://linear.app/acme/issue/ENG-${n}`,
  title: `Issue ${n}`,
  description: null,
  state: S.dev,
  teamId: "eng",
  assigneeId: ME,
  archived: false,
  estimate: null,
  labels: [],
  ...overrides,
});

/** A Linear workspace the tests change between syncs. */
interface Workspace {
  stallViewer?: boolean;
  viewerId?: string;
  issues: LinearIssue[];
  /** API calls that fail as if Linear were down. */
  unavailable: ReadonlyArray<keyof LinearApi["Service"]>;
  /** Runs inside the next `issues` call, while the sync's fetch is pending: the user acts meanwhile. */
  duringIssues: Effect.Effect<void> | null;
  /** Calls answered with a rate limit, with Linear's wait if it gives one. */
  limited: { readonly calls: ReadonlyArray<keyof LinearApi["Service"]>; readonly retryAfterMs?: number };
  /** Every call asked, by name. */
  asked: Array<keyof LinearApi["Service"]>;
}

const workspace = (issues: LinearIssue[]): Workspace => ({
  issues,
  unavailable: [],
  duringIssues: null,
  limited: { calls: [] },
  asked: [],
});

const move = (ws: Workspace, n: number, overrides: Partial<LinearIssue>) =>
  Effect.sync(() => {
    ws.issues = ws.issues.map((i) => (i.id === `issue-${n}` ? { ...i, ...overrides } : i));
  });

/** Answers like Linear does, filtering candidates the way the real query asks for. */
const fakeLinear = (ws: Workspace) => {
  const check = (call: keyof LinearApi["Service"], key: LinearKey) =>
    Effect.sync(() => ws.asked.push(call)).pipe(
      Effect.andThen(
        ws.unavailable.includes(call)
          ? Effect.fail(new LinearError({ reason: "unavailable", message: "Linear is not available (503)." }))
          : ws.limited.calls.includes(call)
            ? Effect.fail(
                new LinearError({
                  reason: "rateLimited",
                  message: "Slow down.",
                  ...(ws.limited.retryAfterMs === undefined ? {} : { retryAfterMs: ws.limited.retryAfterMs }),
                }),
              )
            : Redacted.value(key) === KEY
              ? Effect.void
              : Effect.fail(new LinearError({ reason: "unauthorized", message: "Linear did not accept the API key." })),
      ),
    );
  return Layer.succeed(
    LinearApi,
    LinearApi.of({
      viewer: Effect.fn("fake.viewer")(function* (key: LinearKey) {
        yield* check("viewer", key);
        if (ws.stallViewer) return yield* Effect.never;
        return { id: ws.viewerId ?? ME, name: "Test User", organizationName: "Acme" };
      }),
      teams: Effect.fn("fake.teams")(function* (key: LinearKey) {
        yield* check("teams", key);
        return [{ id: "eng", key: "ENG", name: "Engineering" }];
      }),
      candidates: Effect.fn("fake.candidates")(function* (key: LinearKey, unassignedTeamIds: ReadonlyArray<string>) {
        yield* check("candidates", key);
        return ws.issues.filter(
          (i) =>
            !i.archived &&
            (i.state.type === "unstarted" || i.state.type === "started") &&
            (i.assigneeId === ME || (i.assigneeId === null && unassignedTeamIds.includes(i.teamId))),
        );
      }),
      issues: Effect.fn("fake.issues")(function* (key: LinearKey, ids: ReadonlyArray<string>) {
        yield* check("issues", key);
        const during = ws.duringIssues;
        ws.duringIssues = null;
        if (during !== null) yield* during;
        return ws.issues.filter((i) => ids.includes(i.id));
      }),
      issuesByKey: Effect.fn("fake.issuesByKey")(function* (key: LinearKey, identifiers: ReadonlyArray<string>) {
        yield* check("issuesByKey", key);
        return ws.issues.filter((i) => identifiers.includes(i.identifier));
      }),
      startedStates: Effect.fn("fake.startedStates")(function* (key: LinearKey, teamIds: ReadonlyArray<string>) {
        yield* check("startedStates", key);
        return STARTED_STATES.filter((state) => teamIds.includes(state.teamId));
      }),
    }),
  );
};

const run = <A, E>(
  ws: Workspace,
  effect: Effect.Effect<A, E, LinearSync | TestServices>,
  vault: Layer.Layer<SecretVault> = SecretVault.plain,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        LinearSync.layer.pipe(
          Layer.provideMerge(testLayer({ hooks: IntegrationHooks.fromLinks.pipe(Layer.provide(installedIntegrations)) })),
          Layer.provide(Layer.mergeAll(fakeLinear(ws), vault)),
        ),
      ),
      Effect.scoped,
    ),
  );

const at = setLocalTime;

const ms = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: "Europe/Zurich", adjustForTimeZone: true }));

const connected = Effect.gen(function* () {
  const linear = yield* LinearSync;
  yield* linear.connect(KEY);
  return linear;
});

/** Tasks, day rows and links as the user would see them. */
const state = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    tasks: yield* sql`SELECT id, title, status, running_since_ms IS NOT NULL AS running FROM tasks ORDER BY id`,
    days: yield* sql`SELECT task_id, day FROM task_days ORDER BY task_id, day`,
    links: yield* sql`SELECT task_id, state FROM integration_task_links ORDER BY task_id`,
  };
});

test("a sync imports my issues into the backlog, locks their text, and a second sync changes nothing", async () => {
  const ws = workspace([
    issue(1, { state: S.ready }),
    issue(2, { teamId: "web", assigneeId: null, state: { id: "web-dev", name: "In Progress", type: "started" } }),
    issue(3, { teamId: "geo", assigneeId: null }),
    issue(4, { assigneeId: "user-other" }),
    issue(5, { state: S.testing }),
  ]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.setUnassignedTeams(["web"]);
      yield* linear.sync;
      const first = yield* state;
      yield* linear.sync;
      const second = yield* state;
      const commands = yield* Commands;
      const titleEdit = yield* Effect.flip(
        commands.execute({ _tag: "UpdateTask", taskId: "linear:issue-1", title: "Renamed locally" }),
      );
      // Without a rule for points the estimate is the user's alone.
      yield* commands.execute({ _tag: "UpdateTask", taskId: "linear:issue-1", estimateMinutes: 90 });
      return { first, second, titleEdit: titleEdit.reason };
    }),
  );
  expect(result.first).toEqual({
    // An issue "In Progress" arrives as ready, and nothing lands on a day by itself.
    tasks: [
      { id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 },
      { id: "linear:issue-2", title: "Issue 2", status: "ready", running: 0 },
    ],
    days: [],
    links: [
      { taskId: "linear:issue-1", state: "linked" },
      { taskId: "linear:issue-2", state: "linked" },
    ],
  });
  expect(result.second).toEqual(result.first);
  expect(result.titleEdit).toEqual({
    _tag: "OwnedByIntegration",
    target: { _tag: "TaskField", taskId: "linear:issue-1", field: "title" },
    integrationId: "linear",
  });
});

test("Linear finishes a task only once its timer has stopped", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const commands = yield* Commands;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      yield* commands.execute({ _tag: "Start", taskId: "linear:issue-1" });
      yield* at("2026-11-03T09:30");
      yield* move(ws, 1, { state: S.testing });
      yield* linear.sync;
      const whileRunning = (yield* state).tasks;
      yield* at("2026-11-03T09:45");
      yield* commands.execute({ _tag: "Pause", taskId: "linear:issue-1" });
      yield* linear.sync;
      return { whileRunning, afterPause: (yield* state).tasks };
    }),
  );
  expect(result).toEqual({
    whileRunning: [{ id: "linear:issue-1", title: "Issue 1", status: "started", running: 1 }],
    afterPause: [{ id: "linear:issue-1", title: "Issue 1", status: "done", running: 0 }],
  });
});

test("a task deleted in linday is not imported again", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      yield* (yield* Commands).execute({ _tag: "DeleteTask", taskId: "linear:issue-1" });
      yield* move(ws, 1, { title: "Changed in Linear meanwhile" });
      yield* linear.sync;
      return yield* state;
    }),
  );
  expect(result).toEqual({ tasks: [], days: [], links: [{ taskId: "linear:issue-1", state: "linked" }] });
});

test("a stalled Linear or Keychain check times out before saving and allows a retry", async () => {
  const ws = workspace([]);
  ws.stallViewer = true;
  let stallSeal = true;
  const vault = Layer.succeed(
    SecretVault,
    SecretVault.of({
      seal: Effect.fn("fake.seal")(() =>
        stallSeal ? Effect.never : Effect.succeed({ scheme: "keychain" as const, value: "sealed" }),
      ),
      open: Effect.fn("fake.open")(() => Effect.succeed(Redacted.make(KEY))),
    }),
  );
  await run(
    ws,
    Effect.gen(function* () {
      const linear = yield* LinearSync;
      for (const expected of ["LinearError", "SecretUnavailable"]) {
        const attempt = yield* Effect.forkChild(Effect.flip(linear.connect(KEY)));
        yield* TestClock.adjust("31 seconds");
        expect((yield* Fiber.join(attempt))._tag).toBe(expected);
        expect(Option.isNone(yield* linear.connection)).toBe(true);
        ws.stallViewer = false;
      }
      stallSeal = false;
      yield* linear.connect(KEY);
      expect(Option.isSome(yield* linear.connection)).toBe(true);
    }),
    vault,
  );
});

test("a rejected key or a failed request writes nothing and shows as the last error", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const linear = yield* LinearSync;
      const wrongKey = yield* Effect.flip(linear.connect("lin_api_wrong"));
      const afterWrongKey = yield* linear.connection;
      yield* at("2026-11-03T09:00");
      yield* linear.connect(KEY);
      // The first requests succeed; only the last one fails.
      ws.unavailable = ["startedStates"];
      yield* linear.sync;
      const failed = { connection: yield* linear.connection, tasks: (yield* state).tasks };
      ws.unavailable = [];
      yield* at("2026-11-03T10:00");
      yield* linear.sync;
      const recovered = { connection: yield* linear.connection, tasks: (yield* state).tasks };
      return { wrongKey: wrongKey._tag === "LinearError" ? wrongKey.reason : wrongKey._tag, afterWrongKey, failed, recovered };
    }),
  );
  const settings = { viewerId: ME, viewerName: "Test User", organizationName: "Acme", unassignedTeamIds: [] };
  expect(result).toEqual({
    wrongKey: "unauthorized",
    afterWrongKey: Option.none(),
    failed: {
      connection: Option.some({ ...settings, lastSyncAtMs: null, lastError: "Linear is not available (503)." }),
      tasks: [],
    },
    recovered: {
      connection: Option.some({ ...settings, lastSyncAtMs: ms("2026-11-03T10:00"), lastError: null }),
      tasks: [{ id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 }],
    },
  });
});

test("unticking a team or losing an issue clears the tasks without time; tasks with time stay linked, booked", async () => {
  const WEB_DEV = { id: "web-dev", name: "In Progress", type: "started" };
  const ws = workspace([
    issue(1),
    issue(2),
    issue(3, { teamId: "web", assigneeId: null, state: WEB_DEV }),
    issue(4, { teamId: "web", assigneeId: null, state: WEB_DEV }),
  ]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const commands = yield* Commands;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.setUnassignedTeams(["web"]);
      yield* linear.sync;
      // Planned, but no time: still not worked on.
      yield* commands.execute({ _tag: "Plan", taskId: "linear:issue-2", day: "2026-11-04" });
      yield* commands.execute({ _tag: "Plan", taskId: "linear:issue-3", day: "2026-11-04" });
      yield* commands.execute({ _tag: "Start", taskId: "linear:issue-4" });
      yield* at("2026-11-03T09:30");
      yield* commands.execute({ _tag: "Pause", taskId: "linear:issue-4" });

      yield* linear.setUnassignedTeams([]);
      yield* move(ws, 2, { assigneeId: "user-other" });
      yield* move(ws, 4, { title: "Renamed in Linear" });
      yield* linear.sync;
      const after = yield* state;
      const titleEdit = yield* Effect.flip(
        commands.execute({ _tag: "UpdateTask", taskId: "linear:issue-4", title: "Renamed locally" }),
      );

      const presence = sql`SELECT presence FROM tasks WHERE id = 'linear:issue-4'`;
      const bookedWhileOut = yield* presence;
      yield* linear.setUnassignedTeams(["web"]);
      yield* linear.sync;
      return {
        after,
        presence: [bookedWhileOut, yield* presence],
        titleEdit: titleEdit.reason._tag,
        trackedMs: yield* sql`SELECT SUM(duration_ms) AS ms FROM time_entries WHERE task_id = 'linear:issue-4'`,
        tickedAgain: (yield* state).tasks.map((task) => task.id),
      };
    }),
  );
  expect(result).toEqual({
    after: {
      tasks: [
        { id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 },
        { id: "linear:issue-4", title: "Renamed in Linear", status: "started", running: 0 },
      ],
      days: [{ taskId: "linear:issue-4", day: "2026-11-03" }],
      links: [
        { taskId: "linear:issue-1", state: "linked" },
        { taskId: "linear:issue-4", state: "linked" },
      ],
    },
    titleEdit: "OwnedByIntegration",
    // Out of scope it shows only on its days; back in scope it is in the list again.
    presence: [[{ presence: "booked" }], [{ presence: "listed" }]],
    trackedMs: [{ ms: 30 * 60_000 }],
    // Issue 3 is back in scope and comes back; issue 2 stays Alex's.
    tickedAgain: ["linear:issue-1", "linear:issue-3", "linear:issue-4"],
  });
});

test("a link detached by an earlier version is followed and linked again", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const commands = yield* Commands;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      yield* commands.execute({ _tag: "Start", taskId: "linear:issue-1" });
      yield* at("2026-11-03T09:30");
      yield* commands.execute({ _tag: "Pause", taskId: "linear:issue-1" });
      yield* sql`UPDATE integration_task_links SET state = 'detached'`;
      yield* move(ws, 1, { assigneeId: "user-other", state: S.testing });
      yield* linear.sync;
      return yield* state;
    }),
  );
  expect(result).toEqual({
    tasks: [{ id: "linear:issue-1", title: "Issue 1", status: "done", running: 0 }],
    days: [{ taskId: "linear:issue-1", day: "2026-11-03" }],
    links: [{ taskId: "linear:issue-1", state: "linked" }],
  });
});

test("a reset removes the Linear key, the connection and the links with the data", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      yield* (yield* Admin).resetAllData;
      return yield* sql`
        SELECT (SELECT COUNT(*) FROM integration_secrets) AS secrets,
               (SELECT COUNT(*) FROM integration_connections) AS connections,
               (SELECT COUNT(*) FROM integration_task_links) AS links`;
    }),
  );
  expect(result).toEqual([{ secrets: 0, connections: 0, links: 0 }]);
});

test("a disconnect while a sync is fetching waits for it, so no link of that sync stays behind", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      let disconnecting: Fiber.Fiber<void> | null = null;
      ws.duringIssues = Effect.gen(function* () {
        // Detached: the fetch runs in a fiber of its own, which ends before the disconnect.
        disconnecting = yield* Effect.forkDetach(linear.disconnect);
        // A disconnect that does not wait is done within a few turns; one that waits stays blocked.
        for (let turn = 0; turn < 20; turn++) {
          const connections = yield* sql`SELECT 1 FROM integration_connections`.pipe(Effect.orDie);
          if (connections.length === 0) break;
          yield* Effect.yieldNow;
        }
      });
      yield* linear.sync;
      if (disconnecting !== null) yield* Fiber.join(disconnecting);
      return { ...(yield* state), connection: yield* linear.connection };
    }),
  );
  expect(result).toEqual({
    // The task stays as a local task, as after any disconnect.
    tasks: [{ id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 }],
    days: [],
    links: [],
    connection: Option.none(),
  });
});

test("a sync whose connection is gone before it applies writes no task and no link", async () => {
  const ws = workspace([issue(1), issue(2)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      yield* connected;
      // As a disconnect or reset that did not wait for the sync would leave it.
      ws.duringIssues = sql`DELETE FROM integration_connections`.pipe(Effect.orDie, Effect.asVoid);
      yield* (yield* LinearSync).sync;
      return yield* state;
    }),
  );
  expect(result).toEqual({ tasks: [], days: [], links: [] });
});

test("an import while a sync is fetching stops the sync: it writes nothing into the imported data", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const admin = yield* Admin;
      yield* at("2026-11-03T09:00");
      yield* (yield* Commands).execute({ _tag: "CreateTask", id: "mine", title: "My own task" });
      const linear = yield* connected;
      const backup = yield* admin.exportSnapshot;
      ws.duringIssues = admin.importSnapshot(backup, { dryRun: false }).pipe(Effect.orDie, Effect.asVoid);
      const exit = yield* Effect.exit(linear.sync);
      return {
        interrupted: Exit.hasInterrupts(exit),
        ...(yield* state),
        outcome: yield* sql`SELECT last_sync_at_ms, last_error FROM integration_connections`,
      };
    }),
  );
  expect(result).toEqual({
    interrupted: true,
    tasks: [{ id: "mine", title: "My own task", status: "ready", running: 0 }],
    days: [],
    links: [],
    outcome: [{ lastSyncAtMs: null, lastError: null }],
  });
});

test("in the desktop app the key is stored encrypted and decrypted for every sync", async () => {
  const ws = workspace([issue(1)]);
  // Stands in for the main process: reverses the key; denied as if Keychain access were refused.
  const keychain = { denied: false };
  const reverse = (text: string) => [...text].reverse().join("");
  const vault = Layer.succeed(
    SecretVault,
    SecretVault.of({
      seal: Effect.fn("fake.seal")(function* (secret: Redacted.Redacted<string>) {
        return { scheme: "keychain" as const, value: reverse(Redacted.value(secret)) };
      }),
      open: Effect.fn("fake.open")(function* (sealed: SealedSecret) {
        if (keychain.denied) {
          return yield* new SecretUnavailable({ message: "Could not read the key from the macOS Keychain." });
        }
        return Redacted.make(reverse(sealed.value));
      }),
    }),
  );
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      const stored = yield* sql`SELECT scheme, secret FROM integration_secrets`;
      yield* linear.sync;
      const synced = (yield* state).tasks;
      keychain.denied = true;
      ws.issues.push(issue(2));
      yield* at("2026-11-03T10:00");
      yield* linear.sync;
      return { stored, synced, denied: { tasks: (yield* state).tasks, connection: yield* linear.connection } };
    }),
    vault,
  );
  expect(result).toEqual({
    stored: [{ scheme: "keychain", secret: reverse(KEY) }],
    synced: [{ id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 }],
    denied: {
      tasks: [{ id: "linear:issue-1", title: "Issue 1", status: "ready", running: 0 }],
      connection: Option.some({
        viewerId: ME,
        viewerName: "Test User",
        organizationName: "Acme",
        unassignedTeamIds: [],
        lastSyncAtMs: ms("2026-11-03T09:00"),
        lastError: "Could not read the key from the macOS Keychain.",
      }),
    },
  });
});

test("an issue asked for by its key comes in booked, once, and joins the list when it is in scope", async () => {
  // ENG-5 is in Linear's backlog status: assigned to me, but not in the list.
  const BACKLOG = { id: "eng-backlog", name: "General", type: "backlog" };
  const ws = workspace([issue(5, { state: BACKLOG, title: "Mock backend" }), issue(6, { state: S.testing, assigneeId: null })]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      const before = (yield* state).tasks;
      // Everhour has time on both, and on a key Linear does not know.
      yield* linear.follow(["ENG-5", "ENG-6", "ENG-404"]);
      yield* linear.follow(["ENG-5"]);
      yield* linear.sync;
      const tasks = sql`SELECT id, title, status, presence FROM tasks ORDER BY id`;
      const followed = yield* tasks;
      yield* move(ws, 5, { state: S.ready });
      yield* linear.sync;
      return { before, followed, links: (yield* state).links, inScope: yield* tasks };
    }),
  );
  expect(result).toEqual({
    before: [],
    followed: [
      { id: "linear:issue-5", title: "Mock backend", status: "ready", presence: "booked" },
      // In the hand-off state already: done, and booked.
      { id: "linear:issue-6", title: "Issue 6", status: "done", presence: "booked" },
    ],
    links: [
      { taskId: "linear:issue-5", state: "linked" },
      { taskId: "linear:issue-6", state: "linked" },
    ],
    inScope: [
      { id: "linear:issue-5", title: "Mock backend", status: "ready", presence: "listed" },
      { id: "linear:issue-6", title: "Issue 6", status: "done", presence: "booked" },
    ],
  });
});

test("hand-off choices: none saved before reads as automatic; a choice steers the sync and survives a reconnect", async () => {
  // ENG has two started states, so automatically an issue in Testing is handed off and not imported.
  const ws = workspace([issue(1), issue(5, { state: S.testing })]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      // Settings as an earlier version saved them, without hand-off choices.
      const before = `{"viewerId":"${ME}","viewerName":"Test User","organizationName":"Acme","unassignedTeamIds":[]}`;
      yield* sql`UPDATE integration_connections SET settings = ${before} WHERE integration_id = 'linear'`;
      yield* linear.sync;
      const automatic = (yield* state).tasks.map((task) => task.id);
      yield* linear.setHandOff("eng", "none");
      yield* linear.sync;
      const none = (yield* state).tasks.map((task) => task.id);
      yield* linear.connect(KEY);
      const reconnected = Option.map(yield* linear.connection, (connection) => connection.handOff);
      yield* linear.setHandOff("eng", null);
      const reset = Option.map(yield* linear.connection, (connection) => connection.handOff);
      return { automatic, none, reconnected, reset };
    }),
  );
  expect(result).toEqual({
    automatic: ["linear:issue-1"],
    none: ["linear:issue-1", "linear:issue-5"],
    reconnected: Option.some({ eng: "none" }),
    reset: Option.some({}),
  });
});

test("after a rate limit no request goes to Linear until its wait is over, and nothing is removed", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      ws.limited = { calls: ["issues"], retryAfterMs: 120_000 };
      yield* linear.sync;
      const limited = { tasks: (yield* state).tasks.length, error: Option.map(yield* linear.connection, (c) => c.lastError) };
      ws.limited = { calls: [] };
      ws.asked = [];
      yield* at("2026-11-03T09:01");
      yield* linear.sync;
      yield* linear.follow(["ENG-9"]);
      const askedWhileWaiting = [...ws.asked];
      // Linear's two minutes are over, well before linday's own five.
      yield* at("2026-11-03T09:03");
      yield* linear.sync;
      const askedAfterWait = ws.asked.includes("candidates");
      // Without Linear's wait: five minutes.
      ws.limited = { calls: ["candidates"] };
      yield* at("2026-11-03T10:00");
      yield* linear.sync;
      ws.limited = { calls: [] };
      ws.asked = [];
      yield* at("2026-11-03T10:04");
      yield* linear.sync;
      const askedAfterFour = ws.asked.length;
      yield* at("2026-11-03T10:05");
      yield* linear.sync;
      return {
        limited,
        askedWhileWaiting,
        askedAfterWait,
        askedAfterFour,
        askedAfterFive: ws.asked.length > 0,
        recovered: Option.map(yield* linear.connection, (c) => c.lastError),
        tasks: (yield* state).tasks.length,
      };
    }),
  );
  expect(result).toEqual({
    limited: { tasks: 1, error: Option.some("Slow down.") },
    askedWhileWaiting: [],
    askedAfterWait: true,
    askedAfterFour: 0,
    askedAfterFive: true,
    recovered: Option.some(null),
    tasks: 1,
  });
});

test("while Linear is connected the user's new task is refused, again on retry; integrations still create theirs", async () => {
  const ws = workspace([issue(1)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const commands = yield* Commands;
      yield* at("2026-11-03T09:00");
      const create = { _tag: "CreateTask", id: "local-1", title: "Write the release notes" } as const;
      // A task made before connecting stays the user's.
      yield* commands.execute({ _tag: "CreateTask", id: "before", title: "Made before Linear" });
      const linear = yield* connected;
      yield* linear.sync;
      const refused = yield* Effect.flip(commands.execute(create));
      const retried = yield* Effect.flip(commands.execute(create));
      yield* commands.execute({ _tag: "UpdateTask", taskId: "before", title: "Still mine" });
      yield* commands.execute(
        { _tag: "CreateTask", id: "everhour:42", title: "Weekly meeting", presence: "booked" },
        { _tag: "Integration", integrationId: "everhour" },
      );
      const whileConnected = (yield* state).tasks.map((task) => task.id);
      yield* linear.disconnect;
      yield* commands.execute(create);
      return {
        refused: refused.reason,
        retried: retried.reason,
        whileConnected,
        after: (yield* state).tasks.map((task) => task.id),
      };
    }),
  );
  const reason = { _tag: "TasksFromIntegration", integrationId: "linear" };
  expect(result).toEqual({
    refused: reason,
    retried: reason,
    whileConnected: ["before", "everhour:42", "linear:issue-1"],
    after: ["before", "everhour:42", "linear:issue-1", "local-1"],
  });
});

test("points as time: a rule fills the estimate, follows the issue, keeps what the user changed, and survives a reconnect", async () => {
  const ws = workspace([issue(1, { estimate: 3 }), issue(2, { estimate: 1 }), issue(3)]);
  const result = await run(
    ws,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const commands = yield* Commands;
      const estimates = sql<{
        id: string;
        minutes: number | null;
      }>`SELECT id, estimate_minutes AS minutes FROM tasks ORDER BY id`.pipe(
        Effect.map((rows) => rows.map((row) => [row.id, row.minutes])),
      );
      yield* at("2026-11-03T09:00");
      const linear = yield* connected;
      yield* linear.sync;
      const withoutRule = yield* estimates;
      // Two hours a point: tasks that have no estimate yet get one.
      yield* linear.setPointMinutes("eng", 120);
      yield* linear.sync;
      const filled = yield* estimates;
      // The user makes issue 2 their own; then both issues are estimated again in Linear.
      yield* commands.execute({ _tag: "UpdateTask", taskId: "linear:issue-2", estimateMinutes: 45 });
      yield* move(ws, 1, { estimate: 5 });
      yield* move(ws, 2, { estimate: 8 });
      yield* linear.sync;
      const followed = yield* estimates;
      yield* linear.connect(KEY);
      const reconnected = Option.map(yield* linear.connection, (connection) => connection.pointMinutes);
      // Half the worth: the estimate the sync set follows, the user's does not.
      yield* linear.setPointMinutes("eng", 60);
      yield* linear.sync;
      const halved = yield* estimates;
      yield* linear.setPointMinutes("eng", null);
      yield* linear.sync;
      const cleared = Option.map(yield* linear.connection, (connection) => connection.pointMinutes);
      return { withoutRule, filled, followed, reconnected, halved, cleared, afterClearing: yield* estimates };
    }),
  );
  expect(result).toEqual({
    withoutRule: [
      ["linear:issue-1", null],
      ["linear:issue-2", null],
      ["linear:issue-3", null],
    ],
    filled: [
      ["linear:issue-1", 360],
      ["linear:issue-2", 120],
      ["linear:issue-3", null],
    ],
    followed: [
      ["linear:issue-1", 600],
      ["linear:issue-2", 45],
      ["linear:issue-3", null],
    ],
    reconnected: Option.some({ eng: 120 }),
    halved: [
      ["linear:issue-1", 300],
      ["linear:issue-2", 45],
      ["linear:issue-3", null],
    ],
    cleared: Option.some({}),
    afterClearing: [
      ["linear:issue-1", 300],
      ["linear:issue-2", 45],
      ["linear:issue-3", null],
    ],
  });
});

test("a fresh JSON restore waits for the same Linear viewer and keeps team settings without the API key", async () => {
  const ws = workspace([issue(1)]);
  const json = await run(
    ws,
    Effect.gen(function* () {
      const sync = yield* connected;
      yield* sync.setUnassignedTeams(["web"]);
      yield* sync.setPointMinutes("eng", 60);
      yield* sync.sync;
      return (yield* (yield* Admin).exportJson).json;
    }),
  );
  expect(json.includes(KEY)).toBe(false);
  for (const same of [true, false]) {
    await run(
      ws,
      Effect.gen(function* () {
        const admin = yield* Admin;
        const saved = yield* admin.parseSnapshot(same ? json : json.replace(ME, "other-viewer"));
        yield* admin.importSnapshot(saved, { dryRun: false });
        yield* Ref.set((yield* StorageGuard).replaced, false);
        expect((yield* state).links).toEqual([]);
        expect((yield* admin.exportSnapshot).links?.linear).toEqual(saved.links?.linear);
        const linear = yield* connected;
        expect((yield* state).links).toEqual(same ? [{ taskId: "linear:issue-1", state: "linked" }] : []);
        const settings = Option.getOrThrow(yield* linear.connection);
        expect(settings.unassignedTeamIds).toEqual(same ? ["web"] : []);
        expect(settings.pointMinutes).toEqual(same ? { eng: 60 } : undefined);
      }),
    );
  }
});

test("replacing a Linear key cannot transfer existing links to another viewer", async () => {
  const ws = workspace([issue(1)]);
  await run(
    ws,
    Effect.gen(function* () {
      const sync = yield* connected;
      yield* sync.sync;
      const before = yield* sync.connection;
      ws.viewerId = "another-viewer";
      const result = yield* Effect.result(sync.connect(KEY));
      expect(result._tag).toBe("Failure");
      expect(yield* sync.connection).toEqual(before);
      expect((yield* state).links).toEqual([{ taskId: "linear:issue-1", state: "linked" }]);
    }),
  );
});
