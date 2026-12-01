import { expect, test } from "bun:test";
import { type Command, type DomainEvent, nothingOwned, type Origin } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Commands } from "./Commands";
import { IntegrationHooks, type OwnershipScope } from "./integrations";
import { findViolations } from "./invariants";
import { Reads } from "./Reads";
import { runTest, setLocalTime } from "./testing";

const linear: Origin = { _tag: "Integration", integrationId: "linear" };
const everhour: Origin = { _tag: "Integration", integrationId: "everhour" };

/** Runs a command, then fails the test if any cross-row rule is broken. */
const exec = Effect.fn("exec")(function* (command: Command, origin?: Origin) {
  const changes = yield* (yield* Commands).execute(command, origin);
  const violations = yield* findViolations;
  if (violations.length > 0) return yield* Effect.die(new Error(violations.join("\n")));
  return changes;
});

const at = setLocalTime;

/** Epoch milliseconds of a local time in the test zone. */
const ms = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: "Europe/Zurich", adjustForTimeZone: true }));

const interval = (startedAt: string, endedAt: string) =>
  ({ _tag: "Interval", startedAtMs: ms(startedAt), endedAtMs: ms(endedAt) }) as const;

/** The state a user can see: statuses, day rows and time per day. */
const state = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    tasks: yield* sql`SELECT id, status, running_since_ms IS NOT NULL AS running FROM tasks ORDER BY id`,
    days: yield* sql`SELECT task_id, day, kind, planned_minutes, position FROM task_days ORDER BY task_id, day`,
    time: yield* sql`
      SELECT task_id, day, SUM(duration_ms) / 60000 AS minutes, source FROM time_entries
      GROUP BY task_id, day, source ORDER BY task_id, day`,
  };
});

test("a working day: switching, pausing, finishing, and the next morning", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Write report" });
      yield* exec({ _tag: "CreateTask", id: "b", title: "Review" });
      yield* exec({ _tag: "Plan", taskId: "a", day: "2026-11-03", plannedMinutes: 90 });
      yield* exec({ _tag: "Plan", taskId: "b", day: "2026-11-03" });
      yield* at("2026-11-03T09:00");
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at("2026-11-03T09:30");
      yield* exec({ _tag: "Start", taskId: "b" });
      yield* at("2026-11-03T10:00");
      yield* exec({ _tag: "Pause", taskId: "b" });
      yield* at("2026-11-03T10:30");
      yield* exec({ _tag: "Finish", taskId: "a" });
      yield* at("2026-11-04T08:00");
      yield* exec({ _tag: "DayChange" });
      return yield* state;
    }),
  );
  expect(result).toEqual({
    tasks: [
      { id: "a", status: "done", running: 0 },
      { id: "b", status: "started", running: 0 },
    ],
    days: [
      { taskId: "a", day: "2026-11-03", kind: "planned", plannedMinutes: 90, position: 1000 },
      { taskId: "b", day: "2026-11-03", kind: "planned", plannedMinutes: null, position: 2000 },
      { taskId: "b", day: "2026-11-04", kind: "carried", plannedMinutes: null, position: 1000 },
    ],
    time: [
      { taskId: "a", day: "2026-11-03", minutes: 30, source: "timer" },
      { taskId: "b", day: "2026-11-03", minutes: 30, source: "timer" },
    ],
  });
});

test("a timer left running stops at midnight, and the task starts the next day in Todo", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T23:50");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Late" });
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at("2026-11-04T08:00");
      yield* exec({ _tag: "DayChange" });
      return yield* state;
    }),
  );
  expect(result).toEqual({
    tasks: [{ id: "a", status: "started", running: 0 }],
    days: [
      { taskId: "a", day: "2026-11-03", kind: "worked", plannedMinutes: null, position: 1000 },
      { taskId: "a", day: "2026-11-04", kind: "carried", plannedMinutes: null, position: 1000 },
    ],
    time: [{ taskId: "a", day: "2026-11-03", minutes: 10, source: "timer" }],
  });
});

test("time typed in for an earlier day is accepted after later time was tracked, split at midnight", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-04T09:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Backfilled" });
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at("2026-11-04T10:00");
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* exec({ _tag: "AddTimeEntry", id: "m1", taskId: "a", time: interval("2026-11-02T23:50", "2026-11-03T00:20") });
      return yield* state;
    }),
  );
  expect(result.time).toEqual([
    { taskId: "a", day: "2026-11-02", minutes: 10, source: "manual" },
    { taskId: "a", day: "2026-11-03", minutes: 20, source: "manual" },
    { taskId: "a", day: "2026-11-04", minutes: 60, source: "timer" },
  ]);
});

test("rescheduling to the same day keeps the plan", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Planned" });
      yield* exec({ _tag: "Plan", taskId: "a", day: "2026-11-05", plannedMinutes: 30 });
      const changes = yield* exec({ _tag: "Reschedule", taskId: "a", from: "2026-11-05", to: "2026-11-05" });
      return { changes, days: (yield* state).days };
    }),
  );
  expect(result).toEqual({
    changes: [],
    days: [{ taskId: "a", day: "2026-11-05", kind: "planned", plannedMinutes: 30, position: 1000 }],
  });
});

test("finishing keeps a later day that already has recorded time", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Travelled" });
      yield* exec({ _tag: "Plan", taskId: "a", day: "2026-11-04", plannedMinutes: 60 });
      yield* exec({ _tag: "Plan", taskId: "a", day: "2026-11-05" });
      // Time recorded in a zone that was already on the 4th.
      yield* sql`INSERT INTO time_entries ${sql.insert({
        id: "e1",
        taskId: "a",
        day: "2026-11-04",
        startedAtMs: null,
        endedAtMs: null,
        durationMs: 600_000,
        source: "integration",
      })}`;
      yield* exec({ _tag: "Finish", taskId: "a" });
      return (yield* state).days;
    }),
  );
  expect(result).toEqual([
    { taskId: "a", day: "2026-11-03", kind: "worked", plannedMinutes: null, position: 1000 },
    { taskId: "a", day: "2026-11-04", kind: "worked", plannedMinutes: null, position: 1000 },
  ]);
});

test("editing an entry by id alone moves it to another day and puts the task there", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Moved" });
      yield* exec({ _tag: "AddTimeEntry", id: "m1", taskId: "a", time: interval("2026-11-02T09:00", "2026-11-02T10:00") });
      yield* exec({ _tag: "EditTimeEntry", entryId: "m1", time: interval("2026-11-01T09:00", "2026-11-01T09:30") });
      return yield* state;
    }),
  );
  expect({ days: result.days, time: result.time }).toEqual({
    days: [
      { taskId: "a", day: "2026-11-01", kind: "worked", plannedMinutes: null, position: 1000 },
      { taskId: "a", day: "2026-11-02", kind: "worked", plannedMinutes: null, position: 1000 },
    ],
    time: [{ taskId: "a", day: "2026-11-01", minutes: 30, source: "manual" }],
  });
});

test("a rejected or invalid command writes nothing", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Done" });
      yield* exec({ _tag: "Finish", taskId: "a" });
      const before = yield* state;
      const commands = yield* Commands;
      const reasons = [
        yield* Effect.flip(commands.execute({ _tag: "Start", taskId: "a" })),
        yield* Effect.flip(commands.execute({ _tag: "CreateTask", id: "b", title: "   " })),
        yield* Effect.flip(commands.execute({ _tag: "Plan", taskId: "a", day: "2026-02-30" })),
      ].map((error) => error.reason._tag);
      return { reasons, before, after: yield* state };
    }),
  );
  expect(result.reasons).toEqual(["TaskIsDone", "InvalidInput", "InvalidInput"]);
  expect(result.after).toEqual(result.before);
});

test("a retried duration-only entry from an integration is stored once", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Synced" });
      const pull: Command = {
        _tag: "AddTimeEntry",
        id: "everhour:42",
        taskId: "a",
        time: { _tag: "Duration", day: "2026-11-02", durationMs: 7_200_000 },
      };
      yield* exec(pull, everhour);
      const retry = yield* exec(pull, everhour);
      return { retry, time: (yield* state).time };
    }),
  );
  expect(result).toEqual({ retry: [], time: [{ taskId: "a", day: "2026-11-02", minutes: 120, source: "integration" }] });
});

/** Counts invalidations per table. */
const watchTables = Effect.gen(function* () {
  const reactivity = yield* Reactivity.Reactivity;
  const counts: Record<string, number> = {};
  for (const table of ["tasks", "task_days", "time_entries", "task_transitions", "labels", "task_labels"]) {
    counts[table] = 0;
    reactivity.registerUnsafe([table], () => {
      counts[table] = (counts[table] ?? 0) + 1;
    });
  }
  return counts;
});

test("a command refreshes the tables it wrote, once, after its transaction commits", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Watched" });
      const counts = yield* watchTables;
      const insideOuterTransaction = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* (yield* Commands).execute({ _tag: "Start", taskId: "a" });
          return { ...counts };
        }),
      );
      const afterCommit = { ...counts };
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* (yield* Commands).execute({ _tag: "Pause", taskId: "a" });
            return yield* Effect.fail("abort");
          }),
        )
        .pipe(Effect.ignore);
      return { insideOuterTransaction, afterCommit, afterRollback: { ...counts }, running: (yield* state).tasks };
    }),
  );
  const none = { tasks: 0, task_days: 0, time_entries: 0, task_transitions: 0, labels: 0, task_labels: 0 };
  expect(result).toEqual({
    insideOuterTransaction: none,
    afterCommit: { ...none, tasks: 1, task_days: 1, task_transitions: 1 },
    afterRollback: { ...none, tasks: 1, task_days: 1, task_transitions: 1 },
    running: [{ id: "a", status: "started", running: 1 }],
  });
});

const lockingTitle = (mode: "locked" | "writeThrough", seen: Ref.Ref<Array<[Origin, DomainEvent[]]>>) =>
  Layer.succeed(
    IntegrationHooks,
    IntegrationHooks.of({
      ownership: Effect.fn("ownership")(function* ({ taskIds }: OwnershipScope) {
        return {
          ...nothingOwned,
          taskFields: new Map(taskIds.filter((id) => id === "a").map((id) => [id, { title: { integrationId: "linear", mode } }])),
        };
      }),
      onChange: Effect.fn("onChange")(function* (events: ReadonlyArray<DomainEvent>, origin: Origin) {
        yield* Ref.update(seen, (list) => [...list, [origin, [...events]] as [Origin, DomainEvent[]]]);
      }),
    }),
  );

test("a field locked by an integration rejects the user's edit and accepts the integration's", async () => {
  const seen = Ref.makeUnsafe<Array<[Origin, DomainEvent[]]>>([]);
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "From Linear" }, linear);
      const rejected = yield* Effect.flip(
        (yield* Commands).execute({ _tag: "UpdateTask", taskId: "a", title: "Renamed locally" }),
      );
      yield* exec({ _tag: "UpdateTask", taskId: "a", title: "Renamed in Linear" }, linear);
      const titles = yield* sql`SELECT title FROM tasks`;
      return {
        reason: rejected.reason,
        titles,
        seen: (yield* Ref.get(seen)).map(([o, events]) => [o._tag, events.map((e) => e._tag)]),
      };
    }),
    { hooks: lockingTitle("locked", seen) },
  );
  expect(result).toEqual({
    reason: {
      _tag: "OwnedByIntegration",
      target: { _tag: "TaskField", taskId: "a", field: "title" },
      integrationId: "linear",
    },
    titles: [{ title: "Renamed in Linear" }],
    seen: [
      ["Integration", ["TaskCreated"]],
      ["Integration", ["TaskChanged"]],
    ],
  });
});

test("a write-through field lets the user edit it and reports the change for the integration to push", async () => {
  const seen = Ref.makeUnsafe<Array<[Origin, DomainEvent[]]>>([]);
  const events = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Old" }, linear);
      yield* exec({ _tag: "UpdateTask", taskId: "a", title: "New" });
      return (yield* Ref.get(seen)).at(-1);
    }),
    { hooks: lockingTitle("writeThrough", seen) },
  );
  expect(events).toEqual([
    { _tag: "User" },
    [{ _tag: "TaskChanged", taskId: "a", before: { title: "Old" }, after: { title: "New" } }],
  ]);
});

test("a failing change hook rolls the whole command back", async () => {
  const failing = Layer.succeed(
    IntegrationHooks,
    IntegrationHooks.of({
      ownership: Effect.fn("ownership")(function* (_scope: OwnershipScope) {
        return nothingOwned;
      }),
      onChange: Effect.fn("onChange")(function* (events: ReadonlyArray<DomainEvent>) {
        if (events.some((e) => e._tag === "TimerStarted")) return yield* Effect.die(new Error("outbox full"));
      }),
    }),
  );
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Hooked" });
      const exit = yield* Effect.exit((yield* Commands).execute({ _tag: "Start", taskId: "a" }));
      return { failed: exit._tag === "Failure", state: yield* state };
    }),
    { hooks: failing },
  );
  expect(result).toEqual({
    failed: true,
    state: { tasks: [{ id: "a", status: "ready", running: 0 }], days: [], time: [] },
  });
});

test("a command interrupted inside its transaction still commits and refreshes its tables", async () => {
  // A hook that takes a second inside the transaction, as a write on a busy disk can.
  const slow = Layer.succeed(
    IntegrationHooks,
    IntegrationHooks.of({
      ownership: Effect.fn("ownership")(function* (_scope: OwnershipScope) {
        return nothingOwned;
      }),
      onChange: Effect.fn("onChange")(function* () {
        yield* Effect.sleep("1 second");
      }),
    }),
  );
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      let refreshed = 0;
      (yield* Reactivity.Reactivity).registerUnsafe(["tasks"], () => {
        refreshed++;
      });
      const write = yield* Effect.forkChild((yield* Commands).execute({ _tag: "CreateTask", id: "a", title: "Kept" }), {
        startImmediately: true,
      });
      // As Effect UI does when the component that issued the write goes.
      const interrupted = yield* Effect.forkChild(Fiber.interrupt(write), { startImmediately: true });
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(interrupted);
      return { state: yield* state, refreshed };
    }),
    { hooks: slow },
  );
  expect(result).toEqual({
    state: { tasks: [{ id: "a", status: "ready", running: 0 }], days: [], time: [] },
    refreshed: 1,
  });
});

test("deleting a task refreshes every table its rows were in", async () => {
  const counts = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Deleted" });
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at("2026-11-03T09:30");
      yield* exec({ _tag: "Pause", taskId: "a" });
      const counts = yield* watchTables;
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      return counts;
    }),
  );
  expect(counts).toEqual({ tasks: 1, task_days: 1, time_entries: 1, task_transitions: 1, labels: 0, task_labels: 1 });
});

test("time an integration owns cannot be edited or deleted by the user, by entry id alone", async () => {
  const ownsPulledTime = Layer.effect(
    IntegrationHooks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return IntegrationHooks.of({
        ownership: Effect.fn("ownership")(function* ({ entryIds }: OwnershipScope) {
          if (entryIds.length === 0) return nothingOwned;
          const owned = yield* sql<{ id: string }>`
            SELECT id FROM time_entries WHERE source = 'integration' AND id IN ${sql.in(entryIds)}`.pipe(Effect.orDie);
          return {
            ...nothingOwned,
            entries: new Map(owned.map((row) => [row.id, { integrationId: "everhour", mode: "locked" as const }])),
          };
        }),
        onChange: Effect.fn("onChange")(function* (_events: ReadonlyArray<DomainEvent>) {}),
      });
    }),
  );
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T08:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Synced" });
      yield* exec(
        {
          _tag: "AddTimeEntry",
          id: "everhour:1",
          taskId: "a",
          time: { _tag: "Duration", day: "2026-11-02", durationMs: 3_600_000 },
        },
        everhour,
      );
      const commands = yield* Commands;
      const reasons = [
        yield* Effect.flip(commands.execute({ _tag: "DeleteTimeEntry", entryId: "everhour:1" })),
        yield* Effect.flip(
          commands.execute({ _tag: "EditTimeEntry", entryId: "everhour:1", time: { _tag: "Duration", durationMs: 60_000 } }),
        ),
      ].map((error) => error.reason._tag);
      yield* exec({ _tag: "EditTimeEntry", entryId: "everhour:1", time: { _tag: "Duration", durationMs: 1_800_000 } }, everhour);
      return { reasons, time: (yield* state).time };
    }),
    { hooks: ownsPulledTime },
  );
  expect(result).toEqual({
    reasons: ["OwnedByIntegration", "OwnedByIntegration"],
    time: [{ taskId: "a", day: "2026-11-02", minutes: 30, source: "integration" }],
  });
});

test("commands run together are written together or not at all", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      yield* exec({ _tag: "CreateTask", id: "a", title: "Together" });
      const commands = yield* Commands;
      // Starting works on its own; finishing a missing task does not, so neither is written.
      const error = yield* Effect.flip(
        commands.executeAll([
          { _tag: "Start", taskId: "a" },
          { _tag: "Finish", taskId: "missing" },
        ]),
      );
      return { reason: error.reason._tag, state: yield* state };
    }),
  );
  expect(result).toEqual({
    reason: "TaskNotFound",
    state: { tasks: [{ id: "a", status: "ready", running: 0 }], days: [], time: [] },
  });
});

test("a schedule version is stored once per start day; saving that day again replaces it", async () => {
  const version = (effectiveFrom: string, dayMinutes: number, breakMinutes = 0) => ({
    effectiveFrom,
    monMinutes: dayMinutes,
    tueMinutes: dayMinutes,
    wedMinutes: dayMinutes,
    thuMinutes: dayMinutes,
    friMinutes: 0,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes,
    startMinutes: null,
    breakStartMinutes: null,
    fullTimeMinutes: null,
  });
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* at("2026-11-03T09:00");
      yield* exec({ _tag: "SetWorkSchedule", schedule: version("1970-01-01", 504) });
      yield* exec({ _tag: "SetWorkSchedule", schedule: version("2027-01-04", 540) });
      yield* exec({ _tag: "SetWorkSchedule", schedule: version("2027-01-04", 630, 45) });
      // Saved again with only a start, a break time and a full-time week added: the same row, now with them.
      yield* exec({
        _tag: "SetWorkSchedule",
        schedule: { ...version("2027-01-04", 630, 45), startMinutes: 480, breakStartMinutes: 720, fullTimeMinutes: 2520 },
      });
      yield* exec({ _tag: "SetWorkSchedule", schedule: version("2027-06-01", 480) });
      yield* exec({ _tag: "DeleteWorkSchedule", effectiveFrom: "2027-06-01" });
      const rejected = yield* Effect.flip(
        (yield* Commands).execute({ _tag: "SetWorkSchedule", schedule: version("2027-02-30", 480) }),
      );
      return {
        rows: yield* sql`
          SELECT effective_from, mon_minutes, fri_minutes, break_minutes, start_minutes, break_start_minutes,
                 full_time_minutes
          FROM work_schedules ORDER BY effective_from`,
        rejected: rejected.reason._tag,
      };
    }),
  );
  expect(result).toEqual({
    rows: [
      {
        effectiveFrom: "1970-01-01",
        monMinutes: 504,
        friMinutes: 0,
        breakMinutes: 0,
        startMinutes: null,
        breakStartMinutes: null,
        fullTimeMinutes: null,
      },
      {
        effectiveFrom: "2027-01-04",
        monMinutes: 630,
        friMinutes: 0,
        breakMinutes: 45,
        startMinutes: 480,
        breakStartMinutes: 720,
        fullTimeMinutes: 2520,
      },
    ],
    rejected: "InvalidInput",
  });
});

test("time off is saved under its source's id: a later answer moves, changes and removes entries", async () => {
  const entry = (sourceId: string, startDay: string, parts: Record<string, unknown> = {}) => ({
    sourceId,
    startDay,
    endDay: startDay,
    portion: "full" as const,
    minutes: null as number | null,
    weekends: "skip" as const,
    kind: "Vacation",
    note: null as string | null,
    ...parts,
  });
  const replace = (source: string, entries: ReadonlyArray<ReturnType<typeof entry>>): Command => ({
    _tag: "ReplaceTimeOff",
    source,
    from: "2026-11-01",
    to: "2026-12-31",
    entries,
  });
  const result = await runTest(
    Effect.gen(function* () {
      yield* at("2026-11-03T09:00");
      const refreshed: string[] = [];
      const reactivity = yield* Reactivity.Reactivity;
      reactivity.registerUnsafe(["time_off"], () => refreshed.push("time_off"));
      yield* exec(replace("everhour", [entry("1", "2026-11-27", { portion: "half" }), entry("2", "2026-12-11")]), everhour);
      yield* exec(replace("calendar", [entry("1", "2026-12-24")]));
      const first = yield* (yield* Reads).timeOff;
      const afterFirst = refreshed.length;
      // Everhour now: the half day became two hours, 11 December moved to the 18th, and Christmas is new.
      yield* exec(
        replace("everhour", [
          entry("1", "2026-11-27", { portion: "hours", minutes: 120 }),
          entry("2", "2026-12-18"),
          entry("3", "2026-12-25", { kind: "Holiday", note: "Christmas" }),
        ]),
        everhour,
      );
      const second = yield* (yield* Reads).timeOff;
      // The same answer again writes nothing and refreshes nothing.
      const refreshedBefore = refreshed.length;
      const again = yield* exec(
        replace("everhour", [
          entry("1", "2026-11-27", { portion: "hours", minutes: 120 }),
          entry("2", "2026-12-18"),
          entry("3", "2026-12-25", { kind: "Holiday", note: "Christmas" }),
        ]),
        everhour,
      );
      const againRefreshed = refreshed.length - refreshedBefore;
      // Everything cancelled there: the other source's entry stays.
      yield* exec(replace("everhour", []), everhour);
      return {
        first,
        afterFirst,
        second,
        again: [again.length, againRefreshed],
        last: yield* (yield* Reads).timeOff,
      };
    }),
  );
  const calendar = { source: "calendar", ...entry("1", "2026-12-24") };
  expect(result).toEqual({
    first: [
      { source: "everhour", ...entry("1", "2026-11-27", { portion: "half" }) },
      { source: "everhour", ...entry("2", "2026-12-11") },
      calendar,
    ],
    afterFirst: 2,
    second: [
      { source: "everhour", ...entry("1", "2026-11-27", { portion: "hours", minutes: 120 }) },
      { source: "everhour", ...entry("2", "2026-12-18") },
      calendar,
      { source: "everhour", ...entry("3", "2026-12-25", { kind: "Holiday", note: "Christmas" }) },
    ],
    again: [0, 0],
    last: [calendar],
  });
});
