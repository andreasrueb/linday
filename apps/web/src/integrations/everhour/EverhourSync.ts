import { type Command, type DomainEvent, dayOf, nextDay, type Origin, runningMs, TaskPresence, TaskStatus } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { Commands } from "@/data/Commands";
import { type IntegrationDescriptor, IssueFollower } from "@/data/integrations";
import { findAll, findOne, run } from "@/data/rows";
import type { TableName } from "@/data/schema";
import { toTheEnd, writeTransaction } from "@/data/transaction";
import { SealedSecret, type SecretUnavailable, SecretVault } from "@/data/secrets";
import { interruptIfReplaced, StorageGuard } from "@/data/StorageGuard";
import { LINEAR } from "@/integrations/linear/plan";
import { addDays } from "@/lib/time";
import { baselineBookings } from "./baseline";
import { EverhourApi, EverhourError, type EverhourKey, isNoAccess, type RunningTimer, type TimeRecord } from "./EverhourApi";
import {
  changedDays,
  correctionFor,
  earlySeconds,
  EVERHOUR,
  type EverhourTaskRef,
  everhourStamp,
  keyOfTaskName,
  matchByKey,
  lastHistoryId,
  parseEverhourStamp,
  pendingOutcome,
  runEntries,
} from "./plan";
import { type EverhourStatus, mondayOf, timerOf, weekDays } from "./status";
import { TIME_OFF_DAYS_AHEAD, TIME_OFF_DAYS_BACK } from "./timeOff";

/*
 * The Everhour integration (desktop app only). Everhour is the source of
 * truth for time; linday drives its timer and shows its totals.
 *
 * - Timer: a run started in linday starts the Everhour timer on the matching
 *   task, and stopping it stops Everhour's, which books the run itself. A
 *   timer started or switched in Everhour is followed in linday.
 * - linday's own changes (offline work, added or edited entries, the midnight
 *   stop) go to Everhour as corrections of whole minutes. `everhour_bookings`
 *   keeps, per task and day, linday's share of Everhour's record; a record's
 *   history says what a timer run booked.
 * - Pull: Everhour's totals of recent days are read back. What a record holds
 *   beyond linday's share (time added on the web, the phone, by a colleague)
 *   shows as one duration entry per task and day, named `everhour:<task>:<day>`.
 *   Time removed in Everhour is never put back.
 * - Time off: the user's approved time off is read about once an hour and
 *   replaces what linday has of it, so an entry moved or cancelled in
 *   Everhour is moved or gone here. linday never writes time off.
 */

const origin: Origin = { _tag: "Integration", integrationId: EVERHOUR };

/** Everhour refused the request itself; sending it again as it is changes nothing for now. */
const isRefusal = (error: EverhourError) =>
  error.reason === "dateLocked" || error.reason === "locked" || error.reason === "rejected";

const isEverhourOrigin = (o: Origin) => o._tag === "Integration" && o.integrationId === EVERHOUR;

/**
 * Compares the day of the task's run whose Everhour timer runs again, so that
 * the part of linday's timer before Everhour's goes now, not when it stops.
 */
const compareRunDay = (sql: SqlClient.SqlClient, taskId: string) =>
  run(sql`
    INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
    SELECT task_id, day, 0, 'dirty', 1 FROM everhour_timer_runs
    WHERE task_id = ${taskId} AND phase = 'running' AND day IS NOT NULL
    ON CONFLICT (task_id, day) DO UPDATE SET state = 'dirty', note = NULL, version = version + 1`);

/**
 * Notes what a command changed, inside its transaction: the task days to
 * compare, and the timer runs to mirror. A pause that the sync made itself
 * (the Everhour timer was stopped elsewhere) needs no mirroring, but the
 * midnight stop does, whichever command it came with. A moved start
 * moves the run's start too, which is how the run is told apart from others.
 */
const recordChanges = Effect.fn("Everhour.recordChanges")(function* (
  events: ReadonlyArray<DomainEvent>,
  commandOrigin: Origin,
) {
    const sql = yield* SqlClient.SqlClient;
    const connected = yield* sql`SELECT 1 AS one FROM integration_connections WHERE integration_id = ${EVERHOUR}`.pipe(
      Effect.orDie,
    );
    // Once an account was connected, the days keep being noted while it is
    // disconnected, so that connecting it again sends what changed meanwhile.
    const known = yield* sql`SELECT 1 AS one FROM everhour_account`.pipe(Effect.orDie);
    if (connected.length === 0 && known.length === 0) return;
    for (const { taskId, day } of changedDays(events)) {
      yield* run(sql`
        INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
        VALUES (${taskId}, ${day}, 0, 'dirty', 1)
        ON CONFLICT (task_id, day) DO UPDATE SET state = 'dirty', note = NULL, version = version + 1`);
    }
    if (connected.length === 0) return;
    for (const event of events) {
      if (event._tag !== "TimerStartCorrected") continue;
      yield* run(sql`
        UPDATE everhour_timer_runs SET started_at_ms = ${event.to}
        WHERE task_id = ${event.taskId} AND started_at_ms = ${event.from} AND phase IN ('wanted', 'running')`);
      yield* compareRunDay(sql, event.taskId);
    }
    // The midnight stop is linday's own, also inside a command the sync issued.
    const ownChange = (event: DomainEvent) =>
      !isEverhourOrigin(commandOrigin) || (event._tag === "TimerStopped" && event.midnight);
    for (const event of events) {
      if (!ownChange(event)) continue;
      if (event._tag === "TimerStarted") {
        yield* run(sql`
          INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase)
          VALUES (${event.taskId}, ${event.atMs}, 'wanted')`);
      } else if (event._tag === "TimerStopped" || event._tag === "TimerDiscarded") {
        // Not deleted: its start may be on its way to Everhour right now.
        yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'cancelled' WHERE task_id = ${event.taskId} AND phase = 'wanted'`);
        yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'stopping' WHERE task_id = ${event.taskId} AND phase = 'running'`);
      }
    }
});

/** Everhour owns no task fields; the time it pulls is its own. */
export const everhourDescriptor: IntegrationDescriptor = {
  id: EVERHOUR,
  displayName: "Everhour",
  ownedTaskFields: {},
  ownsPulledTime: true,
  onChange: recordChanges,
};

const EverhourSettings = Schema.Struct({
  userId: Schema.Number,
  userName: Schema.String,
  teamName: Schema.String,
  /** Everhour does not let this account read time off (403 or 404); tracking works all the same. */
  timeOffUnavailable: Schema.optional(Schema.Boolean),
});
type EverhourSettings = typeof EverhourSettings.Type;
const SettingsJson = Schema.fromJsonString(EverhourSettings);

const ConnectionRow = Schema.Struct({
  settings: SettingsJson,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});

/** The connection as the settings page shows it; never includes the key. */
export const EverhourConnection = Schema.Struct({
  ...EverhourSettings.fields,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});
export type EverhourConnection = typeof EverhourConnection.Type;

const MatchedBy = Schema.Literals(["key", "picked", "skipped"]);

const LinkRow = Schema.Struct({
  taskId: Schema.String,
  everhourTaskId: Schema.NullOr(Schema.String),
  everhourTaskName: Schema.NullOr(Schema.String),
  matchedBy: MatchedBy,
});

/** Where a task's time goes: an Everhour task, or nowhere (`skipped`). */
export const EverhourTaskLink = Schema.Struct({
  everhourTaskId: Schema.NullOr(Schema.String),
  everhourTaskName: Schema.NullOr(Schema.String),
  matchedBy: MatchedBy,
});
export type EverhourTaskLink = typeof EverhourTaskLink.Type;

const RunRow = Schema.Struct({
  id: Schema.Int,
  taskId: Schema.String,
  startedAtMs: Schema.Int,
  phase: Schema.Literals(["wanted", "cancelled", "running", "stopping"]),
  day: Schema.NullOr(Schema.String),
  everhourTaskId: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  historyAfter: Schema.NullOr(Schema.Int),
});
type RunRow = typeof RunRow.Type;

const BookingRow = Schema.Struct({
  taskId: Schema.String,
  day: Schema.String,
  bookedS: Schema.Int,
  version: Schema.Int,
  pendingDeltaS: Schema.NullOr(Schema.Int),
  pendingSince: Schema.NullOr(Schema.String),
  /** The Everhour task the lost correction went to, and its record's newest history entry before. */
  pendingTaskId: Schema.NullOr(Schema.String),
  pendingAfter: Schema.NullOr(Schema.Int),
  refusals: Schema.Int,
});
type BookingRow = typeof BookingRow.Type;

const AttentionRow = Schema.Struct({
  taskId: Schema.String,
  title: Schema.NullOr(Schema.String),
  day: Schema.String,
  bookedS: Schema.Int,
  state: Schema.Literal("refused"),
  note: Schema.NullOr(Schema.String),
  localMs: Schema.Int,
  /** When linday sends it again by itself; `null`: Everhour closed the day for good, only the user retries. */
  retryAtMs: Schema.NullOr(Schema.Int),
});

/** A day whose change Everhour refused (a locked day, a completed task). */
export type AttentionDay = typeof AttentionRow.Type;

const UnmatchedRow = Schema.Struct({
  taskId: Schema.String,
  title: Schema.String,
  days: Schema.Int,
  localMs: Schema.Int,
});

/** A task with time to send but no Everhour task yet (deleted tasks cannot get one). */
export type UnmatchedTask = typeof UnmatchedRow.Type;

const ElsewhereRow = Schema.Struct({
  everhourTaskName: Schema.String,
  day: Schema.String,
  seconds: Schema.Int,
});

/** Time in Everhour on a task linday has none for. */
export type ElsewhereTime = typeof ElsewhereRow.Type;

export const EverhourAttention = Schema.Struct({
  refused: Schema.Array(AttentionRow),
  unmatched: Schema.Array(UnmatchedRow),
  elsewhere: Schema.Array(ElsewhereRow),
});
export type EverhourAttention = typeof EverhourAttention.Type;

const RunningTaskRow = Schema.Struct({ id: Schema.String, runningSinceMs: Schema.Int });
const RunningLinkedRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  runningSinceMs: Schema.Int,
  matchedBy: Schema.NullOr(MatchedBy),
  everhourTaskName: Schema.NullOr(Schema.String),
});
const ToSendRow = Schema.Struct({ taskId: Schema.String, day: Schema.String, bookedS: Schema.Int, localS: Schema.Int });
const DayTotalRow = Schema.Struct({ day: Schema.String, seconds: Schema.Int });
const DayRow = Schema.Struct({ day: Schema.String });
const StatusRow = Schema.Struct({ status: TaskStatus });
const TaskDay = Schema.Struct({ taskId: Schema.String, day: Schema.String });
const Total = Schema.Struct({ total: Schema.Int });
const KeyRow = Schema.Struct({ key: Schema.NullOr(Schema.String) });
const TaskIdRow = Schema.Struct({ taskId: Schema.String });
const BookedRow = Schema.Struct({ taskId: Schema.String, day: Schema.String, bookedS: Schema.Int });
const PulledRow = Schema.Struct({ id: Schema.String, taskId: Schema.String, day: Schema.String, durationMs: Schema.Int });
const LinkedTaskRow = Schema.Struct({ taskId: Schema.String, everhourTaskId: Schema.String, presence: TaskPresence });
const Range = Schema.Struct({ from: Schema.String, to: Schema.String });

const AccountRow = Schema.Struct({ userId: Schema.Number, userName: Schema.String, teamName: Schema.String });
const ShareRow = Schema.Struct({ everhourTaskId: Schema.String, bookedS: Schema.Int });
const PulledIdRow = Schema.Struct({ id: Schema.String });
const HeldRow = Schema.Struct({ tasks: Schema.Int, days: Schema.Int, unsent: Schema.Int, totals: Schema.Int });

/**
 * The key belongs to another Everhour account than the one linday holds
 * mappings, bookings and day totals of. Connecting with `startClean` forgets
 * them; `message` says what that discards.
 */
export class EverhourOtherAccount extends Schema.TaggedError<EverhourOtherAccount>()("EverhourOtherAccount", {
  message: Schema.String,
}) {}

/** Disconnecting would leave Everhour's timer running on a run linday mirrors; `disconnectAnyway` does. */
export class EverhourTimerNotStopped extends Schema.TaggedError<EverhourTimerNotStopped>()("EverhourTimerNotStopped", {
  message: Schema.String,
}) {}

/** Everhour only runs in the desktop app, which keeps its key in the macOS Keychain. */
export class EverhourDesktopOnly extends Schema.TaggedError<EverhourDesktopOnly>()("EverhourDesktopOnly", {
  message: Schema.String,
}) {}

const CONNECTIONS: ReadonlyArray<TableName> = ["integration_connections"];
const BOOKINGS: ReadonlyArray<TableName> = ["everhour_bookings"];
const RUNS: ReadonlyArray<TableName> = ["everhour_timer_runs"];
const LINKS: ReadonlyArray<TableName> = ["everhour_task_links"];
const RECORDS: ReadonlyArray<TableName> = ["everhour_records", "everhour_days"];
const SHARES: ReadonlyArray<TableName> = ["everhour_booking_shares"];
const ACCOUNT: ReadonlyArray<TableName> = ["everhour_account"];
const DAYS: ReadonlyArray<TableName> = ["everhour_days"];

/** The ids of the entries a pull writes: `everhour:<task>:<day>`. */
const PULLED_PREFIX = `${EVERHOUR}:`;
const pulledEntryId = (taskId: string, day: string) => `${PULLED_PREFIX}${taskId}:${day}`;

/**
 * The linday task made for an Everhour task linday had none for, when its
 * timer runs (a shared meeting ticket nobody assigned to the user). Stable,
 * so the same Everhour task always gets the same linday task.
 */
const followedTaskId = (everhourTaskId: string) => `${PULLED_PREFIX}${everhourTaskId}`;
const isFollowedTask = (taskId: string) => taskId.startsWith(PULLED_PREFIX);

/** How many days back Everhour's totals are read, today included. */
const PULL_DAYS = 14;
/** How many days back Settings lists Everhour time linday has no task for. */
const ELSEWHERE_DAYS = 7;

/** How long time off read from Everhour is good for; it rarely changes. */
const TIME_OFF_EVERY_MS = 60 * 60_000;
/**
 * How long a day Everhour refused waits before it is sent again: a completed
 * task may be reopened or a lock lifted, which Everhour does not tell linday.
 * The wait doubles with each refusal in a row, up to the longest.
 */
const RETRY_FIRST_MS = 60 * 60_000;
const RETRY_LONGEST_MS = 24 * 60 * 60_000;
/** Every day, for removing all of Everhour's time off. */
const ALL_DAYS = { from: "1970-01-01", to: "9999-12-31" };

/** How long a sync waits for the next one when nothing asks for it earlier. */
const POLL = "1 minute";

/** A correction sent this long before its answer was lost still counts when found in the history (clock skew). */
const PENDING_SLACK_MS = 5 * 60_000;

/**
 * What the timer runs mean for corrections. `busy`: tasks whose run is being
 * started or stopped, which wait until it is settled. `early`: per task and
 * day (`task|day`), the part of linday's timer before Everhour's, which is
 * linday's to send while Everhour's timer runs.
 */
const runShares = (runs: ReadonlyArray<RunRow>) => {
  const busy = new Set<string>();
  const early = new Map<string, number>();
  for (const runRow of runs) {
    const everhourStartMs = runRow.startedAt === null ? null : parseEverhourStamp(runRow.startedAt);
    if (runRow.phase === "running" && runRow.day !== null && everhourStartMs !== null) {
      const key = `${runRow.taskId}|${runRow.day}`;
      early.set(key, (early.get(key) ?? 0) + earlySeconds(runRow.startedAtMs, everhourStartMs));
    } else {
      busy.add(runRow.taskId);
    }
  }
  return { busy, early };
};

/**
 * Everhour's time on work outside the list, per Everhour task and day
 * (`task|day`): on an Everhour task with no linday task or a booked one, the
 * part linday holds nowhere else that day. That is Everhour's time less what
 * linday booked to it and the time beyond that on listed tasks, so time a task
 * booked before it moved to another Everhour task, or was set not to be
 * booked, never shows twice. Shared out in Everhour's order; less than a
 * minute is rounding, not work.
 */
export const outsideShares = (
  records: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly seconds: number }>,
  tasksOf: ReadonlyMap<string, ReadonlyArray<{ readonly taskId: string; readonly presence: TaskPresence }>>,
  booked: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly bookedS: number }>,
): Map<string, number> => {
  const bookedOf = new Map(booked.map((row) => [`${row.taskId}|${row.day}`, row.bookedS]));
  const left = new Map<string, number>();
  const take = (day: string, seconds: number) => left.set(day, (left.get(day) ?? 0) - seconds);
  for (const record of records) take(record.day, -record.seconds);
  for (const row of booked) take(row.day, row.bookedS);
  const listed = (tasks: ReadonlyArray<{ readonly presence: TaskPresence }>) =>
    tasks.length > 1 || (tasks.length === 1 && tasks[0]!.presence === "listed");
  for (const record of records) {
    const tasks = tasksOf.get(record.taskId) ?? [];
    if (tasks.length === 1 && tasks[0]!.presence === "listed") {
      take(record.day, Math.max(0, record.seconds - (bookedOf.get(`${tasks[0]!.taskId}|${record.day}`) ?? 0)));
    }
  }
  const shares = new Map<string, number>();
  for (const record of records) {
    const tasks = tasksOf.get(record.taskId) ?? [];
    if (listed(tasks)) continue;
    const own = tasks.length === 1 ? (bookedOf.get(`${tasks[0]!.taskId}|${record.day}`) ?? 0) : 0;
    const share = Math.max(0, Math.min(record.seconds - own, left.get(record.day) ?? 0));
    if (share < 60) {
      shares.set(`${record.taskId}|${record.day}`, 0);
      continue;
    }
    take(record.day, share);
    shares.set(`${record.taskId}|${record.day}`, share);
  }
  return shares;
};

/** The days `from` to `to` cut at the end of each calendar month, earliest first. */
export const monthsOf = (from: string, to: string): Array<{ readonly from: string; readonly to: string }> => {
  const months: Array<{ from: string; to: string }> = [];
  let start = from;
  while (start <= to) {
    let end = start;
    while (end < to && nextDay(end).slice(0, 7) === start.slice(0, 7)) end = nextDay(end);
    months.push({ from: start, to: end });
    start = nextDay(end);
  }
  return months;
};

export class EverhourSync extends Context.Service<
  EverhourSync,
  {
    readonly connection: Effect.Effect<Option.Option<EverhourConnection>>;
    /**
     * Checks the key with Everhour and stores it in the Keychain. The first
     * time, existing time counts as booked; the same account again sends what
     * changed while it was disconnected. Another account than the one whose
     * state linday holds fails with `EverhourOtherAccount`, unless
     * `startClean`: then that state is forgotten first, and it is a first time.
     */
    connect(
      apiKey: string,
      options?: { readonly startClean?: boolean },
    ): Effect.Effect<void, EverhourError | SecretUnavailable | EverhourDesktopOnly | EverhourOtherAccount>;
    /**
     * Stops Everhour's timer when linday runs it, then forgets the key and
     * Everhour's time off; bookings and task choices stay, so a reconnect sends
     * nothing twice. When the timer cannot be stopped, nothing changes and it
     * fails.
     */
    readonly disconnect: Effect.Effect<void, EverhourTimerNotStopped>;
    /** As `disconnect`, also when Everhour's timer cannot be stopped: it runs on there, and linday forgets it. */
    readonly disconnectAnyway: Effect.Effect<void>;
    /** Mirrors timers, sends corrections (refused days again once an hour) and reads totals and time off. Never fails: problems are stored as the last error. */
    readonly sync: Effect.Effect<void>;
    /** As `sync`, for when the user asks: also reads time off and sends refused days again, however lately that was done. */
    readonly syncAll: Effect.Effect<void>;
    /** Starts the background sync (once): on every `requestSync`, and every minute. */
    readonly start: Effect.Effect<void>;
    /** Asks the background sync to run soon. */
    readonly requestSync: Effect.Effect<void>;
    searchTasks(query: string): Effect.Effect<ReadonlyArray<EverhourTaskRef>, EverhourError | SecretUnavailable>;
    taskLink(taskId: string): Effect.Effect<Option.Option<EverhourTaskLink>>;
    /**
     * Books the task to `task`, or never (`null`). Time waiting for a task is
     * sent to it; time recorded while the task was not booked never is: for a
     * task that was skipped, only changes from now on go to Everhour. While
     * the task's timer runs, Everhour's timer moves to the new task for the
     * rest of the run (or stops, for never); what it booked stays.
     */
    chooseTask(taskId: string, task: EverhourTaskRef | null): Effect.Effect<void>;
    /** Forgets the choice; a task from Linear is matched by its key again. Time recorded while skipped stays out. */
    clearTask(taskId: string): Effect.Effect<void>;
    readonly attention: Effect.Effect<EverhourAttention>;
    /** What the status area shows: Everhour's timer, what waits to be sent, and the week's totals. */
    readonly status: Effect.Effect<EverhourStatus>;
    /** For a refused day. `accept`: leave Everhour as it is. `retry`: send the change again. */
    resolve(taskId: string, day: string, how: "accept" | "retry"): Effect.Effect<void>;
    /**
     * Reads Everhour's day totals and time off of the days `from` to `to`, a
     * month at a time, for a balance that starts before the regular reads go
     * back. Months already read stay when a later one fails.
     */
    readHistory(from: string, to: string): Effect.Effect<{ readonly days: number }, EverhourError | SecretUnavailable>;
  }
>()("linday/integrations/EverhourSync") {
  static readonly layer = Layer.effect(
    EverhourSync,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const api = yield* EverhourApi;
      const vault = yield* SecretVault;
      const commands = yield* Commands;
      const { replaced } = yield* StorageGuard;
      const follower = yield* Effect.serviceOption(IssueFollower);
      const reactivity = yield* Reactivity.Reactivity;
      const zone = yield* DateTime.CurrentTimeZone;
      const scope = yield* Effect.scope;
      const oneAtATime = yield* Semaphore.make(1);
      const wake = yield* Queue.sliding<void>(1);
      const started = yield* Ref.make(false);
      // Whether the last sync of this session reached Everhour. Not stored: the
      // first sync after a launch says it again.
      const reached = yield* Ref.make(Option.none<boolean>());
      // When time off was last asked for in this session, and what went wrong
      // then: a problem stays among the notices until a later read works.
      const timeOffAsked = yield* Ref.make<{ readonly atMs: number; readonly problem: string | null } | null>(null);
      // Whether the next sync sends every refused day again that may lift, however recently it was tried.
      const retryAllRefused = yield* Ref.make(false);
      // Until when Everhour asked linday to wait (429 with `Retry-After`); no request goes out before.
      const holdUntil = yield* Ref.make(0);

      const write = writeTransaction(sql, reactivity);
      /** One transaction, refused after an import or reset; inside it, invalidations wait for the commit. */
      const transactional = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        write(Effect.andThen(interruptIfReplaced(replaced), effect));
      const invalidate = Effect.fnUntraced(function* (tables: ReadonlyArray<TableName>) {
        yield* (yield* Reactivity.Reactivity).invalidate(tables);
      });

      const loadConnection = findOne({
        Request: Schema.Void,
        Result: ConnectionRow,
        execute: () =>
          sql`SELECT settings, last_sync_at_ms, last_error FROM integration_connections WHERE integration_id = ${EVERHOUR}`,
      });
      const loadSecret = findOne({
        Request: Schema.Void,
        Result: SealedSecret,
        execute: () => sql`SELECT scheme, secret AS value FROM integration_secrets WHERE integration_id = ${EVERHOUR}`,
      });
      const loadLink = findOne({
        Request: Schema.String,
        Result: LinkRow,
        execute: (taskId) => sql`
          SELECT task_id, everhour_task_id, everhour_task_name, matched_by FROM everhour_task_links WHERE task_id = ${taskId}`,
      });
      const loadLinearKey = findOne({
        Request: Schema.String,
        Result: KeyRow,
        execute: (taskId) => sql`
          SELECT json_extract(remote, '$.identifier') AS key FROM integration_task_links
          WHERE integration_id = ${LINEAR} AND task_id = ${taskId} AND state = 'linked'`,
      });
      const loadAccount = findOne({
        Request: Schema.Void,
        Result: AccountRow,
        execute: () => sql`SELECT user_id, user_name, team_name FROM everhour_account`,
      });
      const loadShares = findAll({
        Request: TaskDay,
        Result: ShareRow,
        execute: ({ taskId, day }) => sql`
          SELECT everhour_task_id, booked_s FROM everhour_booking_shares
          WHERE task_id = ${taskId} AND day = ${day} ORDER BY booked_s DESC, everhour_task_id`,
      });
      const loadBooking = findOne({
        Request: TaskDay,
        Result: BookingRow,
        execute: ({ taskId, day }) => sql`
          SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
          FROM everhour_bookings WHERE task_id = ${taskId} AND day = ${day} AND state = 'dirty'`,
      });
      const loadAllPulled = findAll({
        Request: Schema.Void,
        Result: PulledIdRow,
        execute: () => sql`
          SELECT id FROM time_entries WHERE source = 'integration' AND id LIKE ${`${PULLED_PREFIX}%`} ORDER BY id`,
      });
      const loadHeld = findOne({
        Request: Schema.Void,
        Result: HeldRow,
        // What starting clean forgets: task choices (not those of the tasks
        // made for Everhour's own tasks, which stay theirs), days with time
        // booked, days with a change not sent, and day totals.
        execute: () => sql`
          SELECT (SELECT COUNT(*) FROM everhour_task_links WHERE task_id NOT LIKE ${`${PULLED_PREFIX}%`}) AS tasks,
                 (SELECT COUNT(*) FROM everhour_bookings WHERE booked_s > 0) AS days,
                 (SELECT COUNT(*) FROM everhour_bookings WHERE state != 'synced') AS unsent,
                 (SELECT COUNT(*) FROM everhour_days) AS totals`,
      });
      const loadRuns = findAll({
        Request: Schema.Void,
        Result: RunRow,
        execute: () => sql`
          SELECT id, task_id, started_at_ms, phase, day, everhour_task_id, started_at, history_after
          FROM everhour_timer_runs ORDER BY id`,
      });
      const loadRun = findOne({
        Request: Schema.Int,
        Result: RunRow,
        execute: (id) => sql`
          SELECT id, task_id, started_at_ms, phase, day, everhour_task_id, started_at, history_after
          FROM everhour_timer_runs WHERE id = ${id}`,
      });
      const loadDirty = findAll({
        Request: Schema.Void,
        Result: BookingRow,
        execute: () => sql`
          SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
          FROM everhour_bookings WHERE state = 'dirty' ORDER BY day, task_id`,
      });
      const loadRetries = findAll({
        // `dueBy` null: every refused day that may lift, however recently it was tried.
        Request: Schema.Struct({ dueBy: Schema.NullOr(Schema.Number) }),
        Result: BookingRow,
        execute: ({ dueBy }) => sql`
          SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
          FROM everhour_bookings
          WHERE state = 'refused' AND retry_at_ms IS NOT NULL AND (${dueBy} IS NULL OR retry_at_ms <= ${dueBy})
          ORDER BY day, task_id`,
      });
      const loadRunning = findOne({
        Request: Schema.Void,
        Result: RunningTaskRow,
        execute: () => sql`SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`,
      });
      const loadRunningLinked = findOne({
        Request: Schema.Void,
        Result: RunningLinkedRow,
        execute: () => sql`
          SELECT t.id, t.title, t.running_since_ms, l.matched_by, l.everhour_task_name
          FROM tasks t LEFT JOIN everhour_task_links l ON l.task_id = t.id
          WHERE t.running_since_ms IS NOT NULL`,
      });
      const loadToSend = findAll({
        Request: Schema.Void,
        Result: ToSendRow,
        // The changed days of tasks that have an Everhour task, with linday's
        // share as `loadLocalS` counts it.
        execute: () => sql`
          SELECT b.task_id, b.day, b.booked_s,
                 (SELECT COALESCE(SUM((e.duration_ms + 59999) / 60000), 0) * 60 FROM time_entries e
                  WHERE e.task_id = b.task_id AND e.day = b.day AND e.source != 'integration') AS local_s
          FROM everhour_bookings b JOIN everhour_task_links l ON l.task_id = b.task_id
          WHERE b.state = 'dirty' AND l.everhour_task_id IS NOT NULL`,
      });
      const loadDayTotals = findAll({
        Request: Range,
        Result: DayTotalRow,
        execute: ({ from, to }) => sql`
          SELECT day, SUM(seconds) AS seconds FROM everhour_records
          WHERE day >= ${from} AND day <= ${to} GROUP BY day`,
      });
      const loadFlaggedDays = findAll({
        Request: Range,
        Result: DayRow,
        // Days with a refused change, or with time of a task waiting for an Everhour task (as `loadUnmatched`).
        execute: ({ from, to }) => sql`
          SELECT DISTINCT b.day FROM everhour_bookings b
          WHERE b.day >= ${from} AND b.day <= ${to}
            AND (b.state = 'refused'
                 OR (b.state = 'dirty'
                     AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = b.task_id)
                     AND NOT EXISTS (SELECT 1 FROM everhour_task_links l WHERE l.task_id = b.task_id)))`,
      });
      const loadStatus = findOne({
        Request: Schema.String,
        Result: StatusRow,
        execute: (taskId) => sql`SELECT status FROM tasks WHERE id = ${taskId}`,
      });
      const loadLocalS = findOne({
        Request: TaskDay,
        Result: Total,
        // linday's share: each of its own entries rounded up to whole minutes,
        // as `localSeconds`. Time pulled from Everhour is not linday's.
        execute: ({ taskId, day }) => sql`
          SELECT COALESCE(SUM((duration_ms + 59999) / 60000), 0) * 60 AS total
          FROM time_entries WHERE task_id = ${taskId} AND day = ${day} AND source != 'integration'`,
      });
      const loadReview = findAll({
        Request: Schema.Void,
        Result: AttentionRow,
        execute: () => sql`
          SELECT b.task_id, t.title, b.day, b.booked_s, b.state, b.note, b.retry_at_ms,
                 (SELECT COALESCE(SUM(e.duration_ms), 0) FROM time_entries e
                  WHERE e.task_id = b.task_id AND e.day = b.day AND e.source != 'integration') AS local_ms
          FROM everhour_bookings b LEFT JOIN tasks t ON t.id = b.task_id
          WHERE b.state = 'refused'
          ORDER BY b.day DESC, t.title`,
      });
      const loadUnmatched = findAll({
        Request: Schema.Void,
        Result: UnmatchedRow,
        execute: () => sql`
          SELECT b.task_id, t.title, COUNT(*) AS days,
                 (SELECT COALESCE(SUM(e.duration_ms), 0) FROM time_entries e
                  WHERE e.task_id = b.task_id AND e.source != 'integration'
                    AND e.day IN (SELECT day FROM everhour_bookings d WHERE d.task_id = b.task_id AND d.state = 'dirty')
                 ) AS local_ms
          FROM everhour_bookings b JOIN tasks t ON t.id = b.task_id
          WHERE b.state = 'dirty'
            AND NOT EXISTS (SELECT 1 FROM everhour_task_links l WHERE l.task_id = b.task_id)
          GROUP BY b.task_id
          ORDER BY t.title`,
      });
      const loadElsewhere = findAll({
        Request: Schema.String,
        Result: ElsewhereRow,
        execute: (from) => sql`
          SELECT r.everhour_task_name, r.day, r.seconds FROM everhour_records r
          WHERE r.day >= ${from} AND r.seconds > 0
            AND NOT EXISTS (SELECT 1 FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
                            WHERE l.everhour_task_id = r.everhour_task_id)
          ORDER BY r.day DESC, r.everhour_task_name`,
      });
      const loadTasksOf = findAll({
        Request: Schema.String,
        Result: TaskIdRow,
        execute: (everhourTaskId) => sql`
          SELECT l.task_id FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
          WHERE l.everhour_task_id = ${everhourTaskId}`,
      });
      const loadTaskByKey = findAll({
        Request: Schema.String,
        Result: TaskIdRow,
        execute: (key) => sql`
          SELECT l.task_id FROM integration_task_links l JOIN tasks t ON t.id = l.task_id
          WHERE l.integration_id = ${LINEAR} AND l.state = 'linked' AND json_extract(l.remote, '$.identifier') = ${key}
            AND NOT EXISTS (SELECT 1 FROM everhour_task_links e WHERE e.task_id = l.task_id)`,
      });
      const loadLinked = findAll({
        Request: Schema.Void,
        Result: LinkedTaskRow,
        execute: () => sql`
          SELECT l.task_id, l.everhour_task_id, t.presence FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
          WHERE l.everhour_task_id IS NOT NULL`,
      });
      const loadBooked = findAll({
        Request: Range,
        Result: BookedRow,
        execute: ({ from, to }) => sql`
          SELECT task_id, day, booked_s FROM everhour_bookings WHERE day >= ${from} AND day <= ${to}`,
      });
      const loadPulled = findAll({
        Request: Range,
        Result: PulledRow,
        execute: ({ from, to }) => sql`
          SELECT id, task_id, day, duration_ms FROM time_entries
          WHERE id LIKE ${`${PULLED_PREFIX}%`} AND day >= ${from} AND day <= ${to}`,
      });
      const encodeSettings = (settings: EverhourSettings) => Schema.encodeEffect(SettingsJson)(settings).pipe(Effect.orDie);

      const connection = Effect.gen(function* () {
        return Option.map(
          yield* loadConnection(),
          (row): EverhourConnection => ({ ...row.settings, lastSyncAtMs: row.lastSyncAtMs, lastError: row.lastError }),
        );
      }).pipe(Effect.withSpan("EverhourSync.connection"));

      const requestSync = Queue.offer(wake, undefined).pipe(Effect.asVoid, Effect.withSpan("EverhourSync.requestSync"));

      /**
       * Forgets what linday holds of another Everhour account: the time pulled
       * from it, the task choices, what was booked and is waiting to be sent,
       * its records and day totals, and its time off. linday's own tasks and
       * time stay; nothing is sent to or taken from either account.
       */
      const startClean = Effect.fnUntraced(function* () {
        const pulled = yield* loadAllPulled();
        // Everhour's own entries and source: refused only when the data was replaced meanwhile.
        yield* commands
          .executeAll(
            [
              ...pulled.map(({ id }): Command => ({ _tag: "DeleteTimeEntry", entryId: id })),
              { _tag: "ReplaceTimeOff", source: EVERHOUR, ...ALL_DAYS, entries: [] },
            ],
            origin,
          )
          .pipe(Effect.orDie);
        // The tasks made for Everhour's own tasks keep theirs: their id is the Everhour task's.
        yield* run(sql`DELETE FROM everhour_task_links WHERE task_id NOT LIKE ${`${PULLED_PREFIX}%`}`);
        yield* run(sql`DELETE FROM everhour_bookings`);
        yield* run(sql`DELETE FROM everhour_booking_shares`);
        yield* run(sql`DELETE FROM everhour_timer_runs`);
        yield* run(sql`DELETE FROM everhour_records`);
        yield* run(sql`DELETE FROM everhour_days`);
        yield* run(sql`DELETE FROM everhour_account`);
        yield* invalidate([...LINKS, ...BOOKINGS, ...SHARES, ...RUNS, ...RECORDS, ...ACCOUNT]);
      });

      const otherAccount = Effect.fnUntraced(function* (
        before: typeof AccountRow.Type,
        now: { readonly name: string; readonly teamName: string },
      ) {
        const held = Option.getOrElse(yield* loadHeld(), () => ({ tasks: 0, days: 0, unsent: 0, totals: 0 }));
        const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
        return new EverhourOtherAccount({
          message:
            `This key belongs to ${now.name} (${now.teamName}), but Linday holds the Everhour data of ` +
            `${before.userName} (${before.teamName}). Connecting starts clean: Linday forgets which Everhour task ` +
            `${count(held.tasks, "task books", "tasks book")} to, what it booked on ${count(held.days, "day", "days")}, ` +
            `${count(held.unsent, "day", "days")} with changes not sent yet (they are sent to neither account), and ` +
            `Everhour's totals of ${count(held.totals, "day", "days")} in your balance. Nothing changes in Everhour, ` +
            `and the time you tracked so far is not sent to ${now.name}.`,
        });
      });

      // Under the sync's permit: it replaces the timer runs and bookings a running sync works on.
      const connect = Effect.fn("EverhourSync.connect")(function* (
        apiKey: string,
        options?: { readonly startClean?: boolean },
      ) {
        const key = Redacted.make(apiKey.trim());
        const sealed = yield* vault.seal(key);
        if (sealed.scheme !== "keychain") {
          return yield* new EverhourDesktopOnly({ message: "Everhour can be connected in the desktop app only." });
        }
        const user = yield* api.me(key);
        // The state linday holds belongs to another account: it is not resumed.
        // Data from before linday remembered the account counts as this one's.
        const before = yield* loadAccount();
        if (Option.isSome(before) && before.value.userId !== user.id) {
          if (options?.startClean !== true) {
            const refusal = yield* otherAccount(before.value, user);
            return yield* refusal;
          }
          yield* startClean().pipe(transactional);
        }
        const settings = yield* encodeSettings({ userId: user.id, userName: user.name, teamName: user.teamName });
        // A timer running in linday: when Everhour's timer already runs on its
        // task, it is taken over (it books its run itself); otherwise Everhour's
        // timer starts now, and the time before goes as a correction.
        const runningBefore = yield* loadRunning();
        const timer = Option.isSome(runningBefore) ? yield* api.currentTimer(key) : Option.none<RunningTimer>();
        const adopted = Option.isSome(timer) ? timer.value : null;
        const adoptedAtMs = adopted === null ? null : parseEverhourStamp(adopted.startedAt);
        const adopt =
          adopted !== null &&
          adoptedAtMs !== null &&
          Option.isSome(runningBefore) &&
          (yield* lindayTaskFor(adopted.taskId, adopted.taskName)) === runningBefore.value.id;
        yield* Effect.gen(function* () {
          yield* run(sql`
            INSERT INTO integration_connections (integration_id, settings) VALUES (${EVERHOUR}, ${settings})
            ON CONFLICT (integration_id) DO UPDATE SET settings = excluded.settings, last_error = NULL`);
          yield* run(sql`
            INSERT INTO integration_secrets (integration_id, scheme, secret)
            VALUES (${EVERHOUR}, ${sealed.scheme}, ${sealed.value})
            ON CONFLICT (integration_id) DO UPDATE SET scheme = excluded.scheme, secret = excluded.secret`);
          yield* run(sql`
            INSERT INTO everhour_account (id, user_id, user_name, team_name) VALUES (1, ${user.id}, ${user.name}, ${user.teamName})
            ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, user_name = excluded.user_name,
              team_name = excluded.team_name`);
          // At the first connection, time tracked before counts as in Everhour
          // already. Connecting the same account again finds every day changed
          // meanwhile noted, so this adds only days linday did not note (data
          // from before it noted them while disconnected).
          yield* baselineBookings.pipe(Effect.provideService(SqlClient.SqlClient, sql));
          // Compare every day once (locally; only days that differ reach
          // Everhour), also those changed before linday noted days while
          // disconnected.
          yield* run(sql`UPDATE everhour_bookings SET state = 'dirty' WHERE state = 'synced'`);
          yield* run(sql`DELETE FROM everhour_timer_runs`);
          const running = yield* loadRunning();
          if (Option.isSome(running)) {
            if (adopt && adopted !== null && adoptedAtMs !== null) {
              yield* run(sql`
                INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase, day, everhour_task_id, started_at)
                VALUES (${running.value.id}, ${running.value.runningSinceMs}, 'running', ${dayOf(adoptedAtMs, zone)},
                        ${adopted.taskId}, ${adopted.startedAt})`);
              yield* compareRunDay(sql, running.value.id);
            } else {
              yield* run(sql`
                INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase)
                VALUES (${running.value.id}, ${running.value.runningSinceMs}, 'wanted')`);
            }
          }
          yield* Ref.set(reached, Option.some(true));
          yield* invalidate([...CONNECTIONS, ...BOOKINGS, ...RUNS, ...ACCOUNT]);
        }).pipe(transactional);
        yield* requestSync;
      }, (effect) => oneAtATime.withPermits(1)(effect), toTheEnd);

      /** The stored key and the connection's user, when connected. */
      const credentials = Effect.gen(function* () {
        const current = yield* loadConnection();
        const secret = yield* loadSecret();
        if (Option.isNone(current) || Option.isNone(secret)) return Option.none();
        const key = yield* vault.open(secret.value);
        return Option.some({ key, userId: current.value.settings.userId });
      });

      const searchTasks = Effect.fn("EverhourSync.searchTasks")(function* (query: string) {
        const creds = yield* credentials;
        if (Option.isNone(creds) || query.trim() === "") return [];
        return yield* api.searchTasks(creds.value.key, query.trim());
      });

      const taskLink = Effect.fn("EverhourSync.taskLink")(function* (taskId: string) {
        return Option.map(
          yield* loadLink(taskId),
          ({ everhourTaskId, everhourTaskName, matchedBy }): EverhourTaskLink => ({
            everhourTaskId,
            everhourTaskName,
            matchedBy,
          }),
        );
      });

      /**
       * A skipped task is booked again: what it recorded while skipped counts
       * as booked, so that only later changes go to Everhour. Its changed days
       * (still marked, as every task's) take linday's share as booked, and so
       * does the part of a timer running on it, up to now.
       */
      const settleSkipped = Effect.fnUntraced(function* (taskId: string) {
        const link = yield* loadLink(taskId);
        if (Option.isNone(link) || link.value.matchedBy !== "skipped") return;
        yield* run(sql`
          UPDATE everhour_bookings
          SET booked_s = (SELECT COALESCE(SUM((e.duration_ms + 59999) / 60000), 0) * 60 FROM time_entries e
                          WHERE e.task_id = everhour_bookings.task_id AND e.day = everhour_bookings.day
                            AND e.source != 'integration'),
              state = 'synced', note = NULL, pending_delta_s = NULL, pending_since = NULL, version = version + 1
          WHERE task_id = ${taskId} AND state = 'dirty'`);
        const running = yield* loadRunning();
        if (Option.isSome(running) && running.value.id === taskId) {
          const sinceMs = running.value.runningSinceMs;
          const day = dayOf(sinceMs, zone);
          // Rounded up as the entry will be once the timer stops.
          const runningS = Math.ceil(runningMs(sinceMs, yield* Clock.currentTimeMillis, zone) / 60_000) * 60;
          const closedS = Option.match(yield* loadLocalS({ taskId, day }), { onNone: () => 0, onSome: (row) => row.total });
          yield* run(sql`
            INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
            VALUES (${taskId}, ${day}, ${closedS + runningS}, 'synced', 1)
            ON CONFLICT (task_id, day) DO UPDATE SET booked_s = booked_s + ${runningS}, version = version + 1`);
        }
        yield* invalidate(BOOKINGS);
      });

      /**
       * A new choice for a task whose timer runs, before the link changes.
       * Everhour's timer stops on the task it runs on, which books what ran
       * there so far, and starts on the new one for the rest of the run (the
       * time before counts as linday's share, `earlySeconds`, which that
       * booking covers). Nothing booked moves. `next`: the Everhour task
       * chosen, `null` for never, `undefined` when the task is matched by its
       * key at the next sync. Returns whether a timer has to start or stop.
       */
      const followChoice = Effect.fnUntraced(function* (taskId: string, next: string | null | undefined) {
        const running = yield* loadRunning();
        if (Option.isNone(running) || running.value.id !== taskId) return false;
        const sinceMs = running.value.runningSinceMs;
        const current = (yield* loadRuns()).find(
          (runRow) =>
            runRow.taskId === taskId &&
            runRow.startedAtMs === sinceMs &&
            (runRow.phase === "wanted" || runRow.phase === "running"),
        );
        // Where Everhour's timer goes now: a start on its way goes to the task
        // linked when it is sent, or to the one its key finds.
        const before = Option.getOrNull(yield* loadLink(taskId));
        const goesTo =
          current === undefined
            ? null
            : current.phase === "running"
              ? current.everhourTaskId
              : (before?.everhourTaskId ?? undefined);
        if (next !== undefined && goesTo === next) return false;
        if (current !== undefined) {
          // A start on its way is stopped as soon as it is answered.
          yield* run(sql`
            UPDATE everhour_timer_runs SET phase = CASE phase WHEN 'running' THEN 'stopping' ELSE 'cancelled' END
            WHERE id = ${current.id}`);
        }
        if (next !== null) {
          yield* run(sql`
            INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase) VALUES (${taskId}, ${sinceMs}, 'wanted')`);
        }
        yield* invalidate(RUNS);
        return true;
      });

      /**
       * Before a task's Everhour task changes: the time it has booked without a
       * place yet (counted as booked at the first connection) is placed on the
       * Everhour task it books to until now, so taking it back later comes off
       * there, not off the new one.
       */
      const placeBookings = Effect.fnUntraced(function* (taskId: string) {
        yield* run(sql`
          INSERT INTO everhour_booking_shares (task_id, day, everhour_task_id, booked_s)
          SELECT b.task_id, b.day, l.everhour_task_id,
                 b.booked_s - COALESCE((SELECT SUM(s.booked_s) FROM everhour_booking_shares s
                                        WHERE s.task_id = b.task_id AND s.day = b.day), 0)
          FROM everhour_bookings b JOIN everhour_task_links l ON l.task_id = b.task_id
          WHERE b.task_id = ${taskId} AND l.everhour_task_id IS NOT NULL
            AND b.booked_s > COALESCE((SELECT SUM(s.booked_s) FROM everhour_booking_shares s
                                       WHERE s.task_id = b.task_id AND s.day = b.day), 0)
          ON CONFLICT (task_id, day, everhour_task_id) DO UPDATE SET booked_s = booked_s + excluded.booked_s`);
        yield* invalidate(SHARES);
      });

      const chooseTask = Effect.fn("EverhourSync.chooseTask")(function* (taskId: string, task: EverhourTaskRef | null) {
        const followed = yield* Effect.gen(function* () {
          yield* placeBookings(taskId);
          if (task !== null) yield* settleSkipped(taskId);
          const followed = yield* followChoice(taskId, task?.id ?? null);
          yield* run(sql`
            INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
            VALUES (${taskId}, ${task?.id ?? null}, ${task?.name ?? null}, ${task === null ? "skipped" : "picked"})
            ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
              everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
          yield* invalidate(LINKS);
          return followed;
        }).pipe(transactional);
        if (followed) yield* requestSync;
      });

      const clearTask = Effect.fn("EverhourSync.clearTask")(function* (taskId: string) {
        const followed = yield* Effect.gen(function* () {
          yield* placeBookings(taskId);
          yield* settleSkipped(taskId);
          const followed = yield* followChoice(taskId, undefined);
          yield* run(sql`DELETE FROM everhour_task_links WHERE task_id = ${taskId}`);
          yield* invalidate(LINKS);
          return followed;
        }).pipe(transactional);
        if (followed) yield* requestSync;
      });

      const attention = Effect.gen(function* () {
        const today = dayOf(yield* Clock.currentTimeMillis, zone);
        return {
          refused: yield* loadReview(),
          unmatched: yield* loadUnmatched(),
          elsewhere: yield* loadElsewhere(addDays(today, 1 - ELSEWHERE_DAYS)),
        };
      }).pipe(Effect.withSpan("EverhourSync.attention"));

      const status = Effect.gen(function* () {
        const today = dayOf(yield* Clock.currentTimeMillis, zone);
        const runs = yield* loadRuns();
        const { busy, early } = runShares(runs);
        let toSendS = 0;
        for (const row of yield* loadToSend()) {
          if (busy.has(row.taskId)) continue;
          toSendS += Math.abs(correctionFor(row.localS + (early.get(`${row.taskId}|${row.day}`) ?? 0), row.bookedS));
        }
        const monday = mondayOf(today);
        const range = { from: monday, to: addDays(monday, 6) };
        const totals = new Map((yield* loadDayTotals(range)).map((row) => [row.day, row.seconds]));
        const flagged = new Set((yield* loadFlaggedDays(range)).map((row) => row.day));
        const lastError = Option.match(yield* loadConnection(), { onNone: () => null, onSome: (row) => row.lastError });
        return {
          // Before the first sync of a session, a stored error says nothing new:
          // assume the quiet case until the sync that is about to run says more.
          reachable: Option.getOrElse(yield* Ref.get(reached), () => lastError === null),
          timer: timerOf(Option.getOrNull(yield* loadRunningLinked()), runs),
          toSendS,
          week: weekDays(today, totals, flagged),
        };
      }).pipe(Effect.withSpan("EverhourSync.status"));

      const resolve = Effect.fn("EverhourSync.resolve")(function* (taskId: string, day: string, how: "accept" | "retry") {
        yield* Effect.gen(function* () {
          if (how === "accept") {
            const localS = Option.match(yield* loadLocalS({ taskId, day }), { onNone: () => 0, onSome: (row) => row.total });
            yield* run(sql`
              UPDATE everhour_bookings
              SET booked_s = ${localS}, state = 'synced', note = NULL, pending_delta_s = NULL, pending_since = NULL,
                  pending_task_id = NULL, pending_after = NULL, refusals = 0, retry_at_ms = NULL
              WHERE task_id = ${taskId} AND day = ${day}`);
          } else {
            // A change linday could not tell arrived: the user checked it did not, so it is sent again.
            yield* run(sql`
              UPDATE everhour_bookings
              SET state = 'dirty', note = NULL,
                  pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL
              WHERE task_id = ${taskId} AND day = ${day}`);
          }
          yield* invalidate(BOOKINGS);
        }).pipe(transactional);
        if (how === "retry") yield* requestSync;
      });

      // ---- the sync ----------------------------------------------------------

      interface Session {
        readonly key: EverhourKey;
        readonly userId: number;
        /** Matches found in this sync, so each task is searched once. */
        readonly matches: Map<string, EverhourTaskLink | null>;
      }

      /** Where the task's time goes; matches a Linear task by its key on first need. */
      const linkFor = Effect.fnUntraced(function* (session: Session, taskId: string) {
        const known = session.matches.get(taskId);
        if (known !== undefined) return known;
        const stored = yield* loadLink(taskId);
        let link: EverhourTaskLink | null = null;
        if (Option.isSome(stored)) {
          link = stored.value;
        } else {
          const linearKey = Option.flatMap(yield* loadLinearKey(taskId), (row) => Option.fromNullishOr(row.key));
          if (Option.isSome(linearKey)) {
            const match = matchByKey(linearKey.value, yield* api.searchTasks(session.key, linearKey.value));
            if (match._tag === "Found") {
              link = { everhourTaskId: match.task.id, everhourTaskName: match.task.name, matchedBy: "key" };
              yield* Effect.gen(function* () {
                yield* run(sql`
                  INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
                  VALUES (${taskId}, ${match.task.id}, ${match.task.name}, 'key')
                  ON CONFLICT (task_id) DO NOTHING`);
                yield* invalidate(LINKS);
              }).pipe(transactional);
            }
          }
        }
        session.matches.set(taskId, link);
        return link;
      });

      const recordFor = Effect.fnUntraced(function* (session: Session, everhourTaskId: string, day: string) {
        const records = yield* api.records(session.key, session.userId, day, day);
        return Option.fromNullishOr(records.find((record) => record.taskId === everhourTaskId));
      });

      /** Moves the part of a task day's booking that is on `everhourTaskId`, never below nothing. */
      const moveShare = Effect.fnUntraced(function* (taskId: string, day: string, everhourTaskId: string, seconds: number) {
        if (seconds === 0) return;
        yield* run(sql`
          INSERT INTO everhour_booking_shares (task_id, day, everhour_task_id, booked_s)
          VALUES (${taskId}, ${day}, ${everhourTaskId}, ${Math.max(0, seconds)})
          ON CONFLICT (task_id, day, everhour_task_id) DO UPDATE SET booked_s = MAX(0, booked_s + ${seconds})`);
        yield* invalidate(SHARES);
      });

      const addBooked = Effect.fnUntraced(function* (taskId: string, day: string, seconds: number, everhourTaskId: string) {
        yield* run(sql`
          INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
          VALUES (${taskId}, ${day}, ${seconds}, 'dirty', 1)
          ON CONFLICT (task_id, day) DO UPDATE SET booked_s = booked_s + ${seconds}, state = 'dirty', note = NULL`);
        yield* moveShare(taskId, day, everhourTaskId, seconds);
        yield* invalidate(BOOKINGS);
      });

      /**
       * Leaves a day to the user, with what linday could not tell in `note`:
       * shown with the refused days, sent again only when the user says so. A
       * lost correction stays noted, so no later sync sends it again by itself.
       */
      const askToCheck = Effect.fnUntraced(function* (taskId: string, day: string, note: string) {
        yield* run(sql`
          UPDATE everhour_bookings SET state = 'refused', note = ${note}, retry_at_ms = NULL
          WHERE task_id = ${taskId} AND day = ${day}`);
        yield* invalidate(BOOKINGS);
      });

      const unreadRunNote =
        "Linday could not read what Everhour's timer booked on this day. Check the day in Everhour: if the run is there, choose Leave it; if not, Try again.";

      /**
       * A run whose Everhour timer has stopped: count what it booked, from the
       * record's history, and compare the day again. When Everhour stopped it
       * (`pauseLinday`), linday's timer stops too, at Everhour's stop time.
       */
      const settleRun = Effect.fnUntraced(function* (session: Session, runRow: RunRow, pauseLinday: boolean) {
        const day = runRow.day ?? "";
        const everhourTaskId = runRow.everhourTaskId ?? "";
        const startedAt = runRow.startedAt ?? "";
        const record = yield* recordFor(session, everhourTaskId, day);
        // A record without history: what the run booked cannot be told.
        const unread = Option.isSome(record) && record.value.history === null;
        const entries = Option.match(record, {
          onNone: () => [],
          onSome: (found) =>
            runEntries(found.history ?? [], { afterId: runRow.historyAfter, startedAt }, session.userId),
        });
        const booked = entries.reduce((sum, entry) => sum + entry.time, 0);
        const now = yield* Clock.currentTimeMillis;
        const last = entries[entries.length - 1];
        const stoppedAtMs = last === undefined ? null : parseEverhourStamp(last.createdAt);
        yield* Effect.gen(function* () {
          yield* run(sql`DELETE FROM everhour_timer_runs WHERE id = ${runRow.id}`);
          yield* invalidate(RUNS);
          yield* addBooked(runRow.taskId, day, booked, everhourTaskId);
          if (unread) {
            // Noted as a lost change of unknown size, which no sync sends by itself.
            yield* run(sql`
              UPDATE everhour_bookings
              SET pending_delta_s = 0, pending_since = ${startedAt}, pending_task_id = ${everhourTaskId},
                  pending_after = ${runRow.historyAfter}
              WHERE task_id = ${runRow.taskId} AND day = ${day}`);
            yield* askToCheck(runRow.taskId, day, unreadRunNote);
          }
          if (pauseLinday) {
            const running = yield* loadRunning();
            if (
              Option.isSome(running) &&
              running.value.id === runRow.taskId &&
              running.value.runningSinceMs === runRow.startedAtMs
            ) {
              const atMs =
                stoppedAtMs === null ? now : Math.min(now, Math.max(runRow.startedAtMs, stoppedAtMs));
              yield* commands.execute({ _tag: "Pause", taskId: runRow.taskId, atMs }, origin).pipe(
                Effect.catchTag("CommandRejected", () => Effect.void),
              );
            }
          }
        }).pipe(transactional);
        return pauseLinday;
      });

      /**
       * Notes the newest history entry of a run's record while its timer is
       * still running (at the first check after it started, and before linday
       * stops it), so that what it books is told apart from what was there,
       * also a run its start replaced in the same second.
       */
      const markHistory = Effect.fnUntraced(function* (session: Session, runRow: RunRow) {
        if (runRow.historyAfter !== null || runRow.everhourTaskId === null || runRow.day === null) return runRow;
        const record = yield* recordFor(session, runRow.everhourTaskId, runRow.day);
        if (Option.isSome(record) && record.value.history === null) return runRow;
        const historyAfter = Option.match(record, { onNone: () => 0, onSome: (found) => lastHistoryId(found.history ?? []) });
        yield* run(sql`UPDATE everhour_timer_runs SET history_after = ${historyAfter} WHERE id = ${runRow.id}`).pipe(
          transactional,
        );
        return { ...runRow, historyAfter };
      });

      const isRun = (timer: Option.Option<RunningTimer>, runRow: RunRow) =>
        Option.isSome(timer) && timer.value.taskId === runRow.everhourTaskId && timer.value.startedAt === runRow.startedAt;

      /** Stops the Everhour timer of a run, when it still runs, and counts what the run booked. */
      const stopRun = Effect.fnUntraced(function* (session: Session, runRow: RunRow) {
        const current = yield* api.currentTimer(session.key);
        if (isRun(current, runRow)) {
          const own = yield* markHistory(session, runRow);
          yield* api.stopTimer(session.key);
          yield* settleRun(session, own, false);
        } else {
          yield* settleRun(session, runRow, false);
        }
      });

      const dropRun = Effect.fnUntraced(function* (id: number) {
        yield* Effect.gen(function* () {
          yield* run(sql`DELETE FROM everhour_timer_runs WHERE id = ${id}`);
          yield* invalidate(RUNS);
        }).pipe(transactional);
      });

      /** Brings Everhour's timer in line with linday's runs, oldest first. Returns notices for the user. */
      const mirrorTimers = Effect.fnUntraced(function* (session: Session) {
        const notices: string[] = [];
        const runs = yield* loadRuns();
        const now = yield* Clock.currentTimeMillis;
        const today = dayOf(now, zone);
        for (const [index, runRow] of runs.entries()) {
          if (runRow.phase === "stopping") {
            yield* stopRun(session, runRow);
          } else if (runRow.phase === "cancelled") {
            // Stopped before its start went out: its time goes as a correction.
            yield* dropRun(runRow.id);
          } else if (runRow.phase === "running") {
            const current = yield* api.currentTimer(session.key);
            if (isRun(current, runRow)) {
              yield* markHistory(session, runRow);
              continue;
            }
            yield* settleRun(session, runRow, true);
            notices.push("Your Everhour timer was stopped outside Linday, so Linday stopped its timer too.");
          } else {
            const running = yield* loadRunning();
            const stillRunning =
              Option.isSome(running) &&
              running.value.id === runRow.taskId &&
              running.value.runningSinceMs === runRow.startedAtMs;
            const day = dayOf(runRow.startedAtMs, zone);
            const link = stillRunning && index === runs.length - 1 && day === today ? yield* linkFor(session, runRow.taskId) : null;
            if (link === null || link.everhourTaskId === null) {
              // Not mirrored: its time goes as a correction once it stops.
              yield* dropRun(runRow.id);
              continue;
            }
            const everhourTaskId = link.everhourTaskId;
            const ours = (current: Option.Option<RunningTimer>): current is Option.Some<RunningTimer> =>
              Option.isSome(current) &&
              current.value.taskId === everhourTaskId &&
              (parseEverhourStamp(current.value.startedAt) ?? 0) >= runRow.startedAtMs - PENDING_SLACK_MS;
            // Already running on that task since the run began (started in
            // Everhour after the task was chosen): adopt it, so the run it books
            // counts as linday's and is not cut short.
            const before = yield* api.currentTimer(session.key);
            const timer = yield* (ours(before) ? Effect.succeed(before.value) : api.startTimer(session.key, everhourTaskId, day)).pipe(
              // The answer was lost: the timer may run anyway. Adopt it when it is
              // ours, so its time is not counted twice.
              Effect.catchIf(
                (error) => error.reason === "unavailable" || error.reason === "invalidResponse",
                (error) =>
                  Effect.flatMap(api.currentTimer(session.key), (current) =>
                    ours(current) ? Effect.succeed(current.value) : Effect.fail(error),
                  ),
              ),
              Effect.catchIf(
                isRefusal,
                (error) =>
                  Effect.gen(function* () {
                    notices.push(`Everhour did not start the timer: ${error.message}`);
                    return null;
                  }),
              ),
            );
            if (timer === null) {
              yield* dropRun(runRow.id);
              continue;
            }
            // Stopped or switched in linday while the start was on its way
            // (the run is `cancelled` now): stop Everhour's timer right away.
            // A start moved meanwhile moved the run's start too.
            yield* Effect.gen(function* () {
              yield* run(sql`
                UPDATE everhour_timer_runs
                SET phase = CASE WHEN phase = 'wanted' AND EXISTS (
                                   SELECT 1 FROM tasks
                                   WHERE id = ${runRow.taskId} AND running_since_ms = everhour_timer_runs.started_at_ms)
                                 THEN 'running' ELSE 'stopping' END,
                    day = ${day}, everhour_task_id = ${timer.taskId}, started_at = ${timer.startedAt}
                WHERE id = ${runRow.id}`);
              yield* compareRunDay(sql, runRow.taskId);
              yield* invalidate([...RUNS, ...BOOKINGS]);
            }).pipe(transactional);
            const started = yield* loadRun(runRow.id);
            if (Option.isSome(started) && started.value.phase === "stopping") yield* stopRun(session, started.value);
          }
        }
        return notices;
      });

      /**
       * The one linday task an Everhour task books to: by its choice, or for a
       * Linear task without one, by the key at the end of the Everhour task's
       * name (then remembered). `null` when there is none, or several.
       */
      const lindayTaskFor = Effect.fnUntraced(function* (everhourTaskId: string, everhourTaskName: string | null) {
        const linked = yield* loadTasksOf(everhourTaskId);
        const key = everhourTaskName === null ? null : keyOfTaskName(everhourTaskName);
        const byKey = key === null ? [] : yield* loadTaskByKey(key);
        // A booked task gives way once Linear lists its issue: the Everhour task books to the listed task from now on.
        if (linked.length === 1 && isFollowedTask(linked[0]!.taskId) && byKey.length === 1 && everhourTaskName !== null) {
          const booked = linked[0]!.taskId;
          const listed = byKey[0]!.taskId;
          yield* Effect.gen(function* () {
            yield* run(sql`DELETE FROM everhour_task_links WHERE task_id = ${booked}`);
            yield* run(sql`
              INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
              VALUES (${listed}, ${everhourTaskId}, ${everhourTaskName}, 'key')`);
            yield* invalidate(LINKS);
          }).pipe(transactional);
          return listed;
        }
        if (linked.length > 0) return linked.length === 1 ? linked[0]!.taskId : null;
        if (byKey.length !== 1 || everhourTaskName === null) return null;
        const taskId = byKey[0]!.taskId;
        yield* Effect.gen(function* () {
          yield* run(sql`
            INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
            VALUES (${taskId}, ${everhourTaskId}, ${everhourTaskName}, 'key')
            ON CONFLICT (task_id) DO NOTHING`);
          yield* invalidate(LINKS);
        }).pipe(transactional);
        return taskId;
      });

      /**
       * Asks Linear for the issues of Everhour tasks with time that have no
       * linday task, or only one booked under Everhour's name.
       */
      const followKeys = Effect.fnUntraced(function* (
        records: ReadonlyArray<{ readonly taskId: string; readonly taskName: string | null; readonly seconds: number }>,
      ) {
        if (Option.isNone(follower)) return;
        const keys = new Set<string>();
        for (const record of records) {
          const key = record.seconds > 0 && record.taskName !== null ? keyOfTaskName(record.taskName) : null;
          if (key === null || keys.has(key)) continue;
          // linday has the issue already: the key matches it without asking.
          if ((yield* loadTaskByKey(key)).length > 0) continue;
          const linked = yield* loadTasksOf(record.taskId);
          if (linked.length === 0 || (linked.length === 1 && isFollowedTask(linked[0]!.taskId))) keys.add(key);
        }
        if (keys.size > 0) yield* follower.value.follow([...keys]);
      });

      /**
       * A booked task for time on an Everhour task the list holds none for (a
       * planning issue nobody is assigned to, an internal task): it shows on
       * the days with time only. `null` when the user unlinked it before.
       */
      const bookedTaskFor = Effect.fnUntraced(function* (everhourTaskId: string, everhourTaskName: string | null) {
        const taskId = followedTaskId(everhourTaskId);
        if (Option.isSome(yield* loadStatus(taskId))) return null;
        const name = everhourTaskName?.trim() || everhourTaskId;
        yield* Effect.gen(function* () {
          yield* commands.execute({ _tag: "CreateTask", id: taskId, title: name, presence: "booked" }, origin);
          yield* run(sql`
            INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
            VALUES (${taskId}, ${everhourTaskId}, ${name}, 'picked')
            ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
              everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
          yield* invalidate(LINKS);
        }).pipe(transactional);
        return taskId;
      });

      /**
       * A timer started in Everhour (on the web, the phone, or by switching
       * there): linday's timer follows it, from Everhour's start, and stopping
       * it in linday stops Everhour's. An Everhour task linday has no task for
       * gets one, booked to it; it starts again when finished, since only
       * Everhour says when it is worked on. A task the user unlinked from it,
       * or several tasks booking to it, are left alone.
       */
      const followEverhourTimer = Effect.fnUntraced(function* (session: Session) {
        if ((yield* loadRuns()).length > 0) return;
        const current = yield* api.currentTimer(session.key);
        if (Option.isNone(current)) return;
        const timer = current.value;
        const startedAtMs = parseEverhourStamp(timer.startedAt);
        if (startedAtMs === null) return;
        yield* followKeys([{ taskId: timer.taskId, taskName: timer.taskName, seconds: 1 }]);
        const known = yield* lindayTaskFor(timer.taskId, timer.taskName);
        if (known === null && (yield* loadTasksOf(timer.taskId)).length > 0) return;
        const taskId = known ?? followedTaskId(timer.taskId);
        const status = Option.map(yield* loadStatus(taskId), (row) => row.status);
        if (known === null && Option.isSome(status)) return;
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.gen(function* () {
          if (known === null) {
            const name = timer.taskName?.trim() || timer.taskId;
            yield* commands.execute({ _tag: "CreateTask", id: taskId, title: name, presence: "booked" }, origin);
            yield* run(sql`
              INSERT INTO everhour_task_links (task_id, everhour_task_id, everhour_task_name, matched_by)
              VALUES (${taskId}, ${timer.taskId}, ${name}, 'picked')
              ON CONFLICT (task_id) DO UPDATE SET everhour_task_id = excluded.everhour_task_id,
                everhour_task_name = excluded.everhour_task_name, matched_by = excluded.matched_by`);
            yield* invalidate(LINKS);
          } else if (isFollowedTask(taskId) && Option.contains(status, "done")) {
            yield* commands.execute({ _tag: "Reopen", taskId }, origin);
          }
          const before = yield* loadRunning();
          if (Option.isNone(before) || before.value.id !== taskId) {
            yield* commands.execute({ _tag: "Start", taskId }, origin);
            if (startedAtMs < now && dayOf(startedAtMs, zone) === dayOf(now, zone)) {
              yield* commands
                .execute({ _tag: "CorrectRunningStart", taskId, atMs: startedAtMs }, origin)
                .pipe(Effect.catchTag("CommandRejected", () => Effect.void));
            }
          }
          const running = yield* loadRunning();
          if (Option.isNone(running) || running.value.id !== taskId) return;
          yield* run(sql`
            INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase, day, everhour_task_id, started_at)
            VALUES (${taskId}, ${running.value.runningSinceMs}, 'running', ${dayOf(startedAtMs, zone)},
                    ${timer.taskId}, ${timer.startedAt})`);
          // linday's timer may have run before Everhour's.
          yield* compareRunDay(sql, taskId);
          yield* invalidate([...RUNS, ...BOOKINGS]);
        }).pipe(
          transactional,
          // A finished task does not start again; Everhour's timer runs on alone.
          Effect.catchTag("CommandRejected", () => Effect.void),
        );
      });

      /**
       * Reads the user's time off, at most once per `TIME_OFF_EVERY_MS`, and
       * replaces what linday has of Everhour's in the days asked about. When
       * the read fails nothing is written: what is saved stays, since a failed
       * answer does not say that the time off is gone. It never fails the
       * sync; the problem is returned as a notice until a read works again.
       * An account Everhour does not let read time off (403, 404) has none:
       * that is no problem, the connection says so once (`timeOffUnavailable`).
       */
      const pullTimeOff = Effect.fnUntraced(function* (session: Session) {
        const now = yield* Clock.currentTimeMillis;
        const asked = yield* Ref.get(timeOffAsked);
        if (asked !== null && now - asked.atMs < TIME_OFF_EVERY_MS) return asked.problem;
        const today = dayOf(now, zone);
        const range = { from: addDays(today, -TIME_OFF_DAYS_BACK), to: addDays(today, TIME_OFF_DAYS_AHEAD) };
        const read = yield* api.timeOff(session.key, session.userId, range.from, range.to).pipe(
          Effect.flatMap((entries) => commands.execute({ _tag: "ReplaceTimeOff", source: EVERHOUR, ...range, entries }, origin)),
          Effect.as({ problem: null, unavailable: false as boolean | null }),
          Effect.catch((error) =>
            Effect.succeed(
              error._tag === "EverhourError" && isNoAccess(error)
                ? { problem: null, unavailable: true }
                : {
                    problem: `Time off could not be read from Everhour, so it may be out of date. (${
                      error._tag === "EverhourError" ? error.message : error.reason._tag
                    })`,
                    // A failure says nothing about access.
                    unavailable: null,
                  },
            ),
          ),
        );
        if (read.unavailable !== null) yield* noteTimeOffAccess(read.unavailable);
        yield* Ref.set(timeOffAsked, { atMs: now, problem: read.problem });
        return read.problem;
      });

      /** Notes on the connection whether Everhour lets the account read time off, when that changed. */
      const noteTimeOffAccess = Effect.fnUntraced(function* (unavailable: boolean) {
        const current = yield* loadConnection();
        if (Option.isNone(current) || (current.value.settings.timeOffUnavailable === true) === unavailable) return;
        const settings = yield* encodeSettings({
          userId: current.value.settings.userId,
          userName: current.value.settings.userName,
          teamName: current.value.settings.teamName,
          ...(unavailable ? { timeOffUnavailable: true } : {}),
        });
        yield* Effect.gen(function* () {
          yield* run(sql`UPDATE integration_connections SET settings = ${settings} WHERE integration_id = ${EVERHOUR}`);
          yield* invalidate(CONNECTIONS);
        }).pipe(transactional);
      });

      /** Everhour's total of every day in `range`, 0 for a day without records: the day was read. */
      const putDayTotals = Effect.fnUntraced(function* (
        range: { readonly from: string; readonly to: string },
        records: ReadonlyArray<{ readonly day: string; readonly seconds: number }>,
      ) {
        const totals = new Map<string, number>();
        for (const record of records) totals.set(record.day, (totals.get(record.day) ?? 0) + record.seconds);
        for (let day = range.from; day <= range.to; day = nextDay(day)) {
          const seconds = totals.get(day) ?? 0;
          yield* run(sql`
            INSERT INTO everhour_days (day, seconds) VALUES (${day}, ${seconds})
            ON CONFLICT (day) DO UPDATE SET seconds = excluded.seconds`);
        }
      });

      const readHistory = Effect.fn("EverhourSync.readHistory")(function* (from: string, to: string) {
        const creds = yield* credentials;
        if (Option.isNone(creds)) {
          return yield* new EverhourError({ reason: "rejected", message: "Everhour is not connected." });
        }
        const { key, userId } = creds.value;
        let days = 0;
        for (const month of monthsOf(from, to)) {
          const records = yield* api.records(key, userId, month.from, month.to);
          // An account that may not read time off still gets its day totals.
          const timeOff = yield* api.timeOff(key, userId, month.from, month.to).pipe(
            Effect.catchIf(isNoAccess, () => Effect.succeed(null)),
          );
          yield* Effect.gen(function* () {
            yield* putDayTotals(month, records);
            yield* invalidate(DAYS);
          }).pipe(transactional);
          if (timeOff === null) continue;
          yield* commands.execute({ _tag: "ReplaceTimeOff", source: EVERHOUR, ...month, entries: timeOff }, origin).pipe(
            Effect.catchTag("CommandRejected", (error) =>
              Effect.fail(
                new EverhourError({ reason: "invalidResponse", message: `Everhour's time off could not be saved (${error.reason._tag}).` }),
              ),
            ),
          );
        }
        for (const month of monthsOf(from, to)) {
          for (let day = month.from; day <= month.to; day = nextDay(day)) days++;
        }
        return { days };
      }, (effect) => oneAtATime.withPermits(1)(effect), toTheEnd);

      /**
       * Reads Everhour's totals of recent days and shows what a record holds
       * beyond linday's share as an entry of Everhour's. Runs after the timers
       * and corrections, so linday's share is up to date; a running timer is
       * not in a record yet, on either side.
       */
      const pull = Effect.fnUntraced(function* (session: Session) {
        const today = dayOf(yield* Clock.currentTimeMillis, zone);
        const range = { from: addDays(today, 1 - PULL_DAYS), to: today };
        const records = (yield* api.records(session.key, session.userId, range.from, range.to)).flatMap((record) =>
          record.taskId === null ? [] : [{ ...record, taskId: record.taskId }],
        );
        yield* Effect.gen(function* () {
          yield* run(sql`DELETE FROM everhour_records WHERE day >= ${range.from} AND day <= ${range.to}`);
          for (const record of records) {
            yield* run(sql`
              INSERT INTO everhour_records (everhour_task_id, everhour_task_name, day, seconds)
              VALUES (${record.taskId}, ${record.taskName ?? record.taskId}, ${record.day}, ${record.seconds})
              ON CONFLICT (everhour_task_id, day) DO UPDATE SET seconds = excluded.seconds`);
          }
          yield* putDayTotals(range, records);
          yield* invalidate(RECORDS);
        }).pipe(transactional);

        // Everhour tasks with time: matched to a task by key first.
        const withTime = [...new Map(records.filter((record) => record.seconds > 0).map((r) => [r.taskId, r])).values()];
        for (const record of withTime) yield* lindayTaskFor(record.taskId, record.taskName);
        const booked = yield* loadBooked(range);
        const tasksByEverhourTask = Effect.fnUntraced(function* () {
          const tasksOf = new Map<string, Array<{ taskId: string; presence: TaskPresence }>>();
          for (const link of yield* loadLinked()) {
            tasksOf.set(link.everhourTaskId, [...(tasksOf.get(link.everhourTaskId) ?? []), link]);
          }
          return tasksOf;
        });

        // Time outside the list that linday holds nowhere else: Linear takes in
        // the issue as a booked task, else it is booked under Everhour's name;
        // such a task gives way once Linear has the issue.
        const first = outsideShares(records, yield* tasksByEverhourTask(), booked);
        const outside = withTime.filter((record) =>
          records.some((other) => other.taskId === record.taskId && (first.get(`${other.taskId}|${other.day}`) ?? 0) > 0),
        );
        yield* followKeys(outside);
        for (const record of outside) {
          const taskId = yield* lindayTaskFor(record.taskId, record.taskName);
          if (taskId === null && (yield* loadTasksOf(record.taskId)).length === 0) {
            yield* bookedTaskFor(record.taskId, record.taskName).pipe(
              Effect.catchTag("CommandRejected", () => Effect.succeed(null)),
            );
          }
        }

        const tasksOf = yield* tasksByEverhourTask();
        const shares = outsideShares(records, tasksOf, booked);
        const bookedOf = new Map(booked.map((row) => [`${row.taskId}|${row.day}`, row.bookedS]));
        const wanted = new Map<string, { taskId: string; day: string; ms: number }>();
        for (const record of records) {
          const tasks = tasksOf.get(record.taskId) ?? [];
          if (tasks.length !== 1) continue;
          const { taskId, presence } = tasks[0]!;
          const seconds =
            presence === "listed"
              ? Math.max(0, record.seconds - (bookedOf.get(`${taskId}|${record.day}`) ?? 0))
              : (shares.get(`${record.taskId}|${record.day}`) ?? 0);
          wanted.set(pulledEntryId(taskId, record.day), { taskId, day: record.day, ms: seconds * 1000 });
        }

        const execute = (command: Command) =>
          commands.execute(command, origin).pipe(Effect.catchTag("CommandRejected", () => Effect.void));
        for (const entry of yield* loadPulled(range)) {
          const want = wanted.get(entry.id);
          wanted.delete(entry.id);
          if (want === undefined || want.ms === 0) {
            yield* execute({ _tag: "DeleteTimeEntry", entryId: entry.id });
          } else if (want.ms !== entry.durationMs) {
            yield* execute({ _tag: "EditTimeEntry", entryId: entry.id, time: { _tag: "Duration", durationMs: want.ms } });
          }
        }
        for (const [id, want] of wanted) {
          if (want.ms > 0) {
            yield* execute({
              _tag: "AddTimeEntry",
              id,
              taskId: want.taskId,
              time: { _tag: "Duration", day: want.day, durationMs: want.ms },
            });
          }
        }
      });

      type Outcome =
        | {
            readonly bookedDelta: number;
            readonly state: "synced";
            /** The Everhour task the change went to or came off. */
            readonly on?: string;
            /** Part of the change is still to make (time to take back from another Everhour task). */
            readonly more?: boolean;
            /** Time added: Everhour's day total grew by `bookedDelta` too. */
            readonly added?: boolean;
          }
        | { readonly state: "refused"; readonly error: EverhourError };

      const SYNCED = { bookedDelta: 0, state: "synced" } as const;

      /**
       * Ends a correction: the booked amount moves, and the day is settled
       * unless it changed meanwhile, or more is still to send. A refused day
       * waits longer with each refusal in a row before it is sent again; one
       * Everhour closed for good is not sent again by itself.
       */
      const settle = Effect.fnUntraced(function* (row: BookingRow, outcome: Outcome) {
        const now = yield* Clock.currentTimeMillis;
        const refused = outcome.state === "refused";
        const refusals = refused ? row.refusals + 1 : 0;
        const retryAtMs =
          !refused || outcome.error.reason === "dateLocked"
            ? null
            : now + Math.min(RETRY_LONGEST_MS, RETRY_FIRST_MS * 2 ** Math.min(refusals - 1, 16));
        const note = refused ? noteOf(outcome.error) : null;
        const bookedDelta = refused ? 0 : outcome.bookedDelta;
        const settled = refused || outcome.more !== true;
        yield* Effect.gen(function* () {
          yield* run(sql`
            UPDATE everhour_bookings
            SET booked_s = booked_s + ${bookedDelta},
                pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL,
                state = CASE WHEN version = ${row.version} AND ${settled ? 1 : 0} = 1 THEN ${outcome.state} ELSE 'dirty' END,
                note = CASE WHEN version = ${row.version} THEN ${note} ELSE NULL END,
                refusals = ${refusals}, retry_at_ms = ${retryAtMs}
            WHERE task_id = ${row.taskId} AND day = ${row.day}`);
          if (!refused && outcome.on !== undefined) yield* moveShare(row.taskId, row.day, outcome.on, bookedDelta);
          if (!refused && outcome.added === true) {
            // The day's total holds it from now, as the booking does, not only
            // from the next pull: the balance takes a running timer's booked part
            // off the total (`runBookedSeconds`).
            yield* run(sql`UPDATE everhour_days SET seconds = seconds + ${bookedDelta} WHERE day = ${row.day}`);
            yield* invalidate(DAYS);
          }
          yield* invalidate(BOOKINGS);
        }).pipe(transactional);
      });

      const noteOf = (error: EverhourError) =>
        error.reason === "dateLocked"
          ? `Everhour no longer takes changes on this day: ${error.message}`
          : error.reason === "locked"
            ? `Everhour has locked this day: ${error.message}`
            : `Everhour refused the change: ${error.message}`;

      const lostNote = (deltaS: number) =>
        `Linday cannot tell whether Everhour got its last change of this day (${deltaS > 0 ? "+" : "-"}${Math.round(
          Math.abs(deltaS) / 60,
        )} min). Check the day in Everhour: if the change is there, choose Leave it; if not, Try again.`;

      /** linday's share of a day: its closed entries, and `earlyS` of a timer still running. */
      const localOf = Effect.fnUntraced(function* (row: BookingRow, earlyS: number) {
        const closed = Option.match(yield* loadLocalS({ taskId: row.taskId, day: row.day }), {
          onNone: () => 0,
          onSome: (found) => found.total,
        });
        return closed + earlyS;
      });

      /**
       * Where time taken back comes off: the Everhour task it was booked to.
       * First the task booked to now (with the time that has no place yet),
       * then the others, most first. `null` when nothing is booked anywhere.
       */
      const takeBackFrom = Effect.fnUntraced(function* (row: BookingRow, everhourTaskId: string, bookedS: number) {
        const shares = yield* loadShares({ taskId: row.taskId, day: row.day });
        const placed = shares.reduce((sum, share) => sum + share.bookedS, 0);
        const here = (shares.find((share) => share.everhourTaskId === everhourTaskId)?.bookedS ?? 0) + Math.max(0, bookedS - placed);
        if (here > 0) return { everhourTaskId, availableS: here };
        const elsewhere = shares.find((share) => share.everhourTaskId !== everhourTaskId && share.bookedS > 0);
        return elsewhere === undefined ? null : { everhourTaskId: elsewhere.everhourTaskId, availableS: elsewhere.bookedS };
      });

      /**
       * Sends one day's correction: time added goes to `everhourTaskId`, the
       * task's Everhour task now; time taken back comes off where it was
       * booked, one Everhour task at a time. Returns whether more is to send.
       * Fails only when Everhour cannot be reached.
       */
      const correct = Effect.fnUntraced(function* (
        session: Session,
        row: BookingRow,
        everhourTaskId: string,
        earlyS: number,
      ) {
        let booked = row.bookedS;
        if (row.pendingDeltaS !== null && row.pendingSince !== null) {
          const pending = { deltaS: row.pendingDeltaS, since: row.pendingSince, after: row.pendingAfter };
          const sentTo = row.pendingTaskId ?? everhourTaskId;
          const record = yield* recordFor(session, sentTo, row.day);
          // No record: the change created none, so it did not arrive.
          const outcome = Option.match(record, {
            onNone: () => "missing" as const,
            onSome: (found) => pendingOutcome(found.history, pending, session.userId),
          });
          if (outcome === "unknown") {
            yield* askToCheck(row.taskId, row.day, pending.deltaS === 0 ? unreadRunNote : lostNote(pending.deltaS)).pipe(
              transactional,
            );
            return false;
          }
          if (outcome === "arrived") booked += pending.deltaS;
          yield* Effect.gen(function* () {
            yield* run(sql`
              UPDATE everhour_bookings
              SET booked_s = ${booked}, pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL
              WHERE task_id = ${row.taskId} AND day = ${row.day}`);
            if (outcome === "arrived") yield* moveShare(row.taskId, row.day, sentTo, pending.deltaS);
          }).pipe(transactional);
        }
        const delta = correctionFor(yield* localOf(row, earlyS), booked);
        const settled = { ...row, bookedS: booked };
        if (delta === 0) {
          yield* settle(settled, SYNCED);
          return false;
        }

        const markPending = (deltaS: number, sentTo: string, after: number | null) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            run(sql`
              UPDATE everhour_bookings
              SET pending_delta_s = ${deltaS}, pending_since = ${everhourStamp(now - PENDING_SLACK_MS)},
                  pending_task_id = ${sentTo}, pending_after = ${after}
              WHERE task_id = ${row.taskId} AND day = ${row.day}`).pipe(transactional),
          );

        if (delta > 0) {
          // The record's newest change before this one: a lost answer is looked up after it.
          const before = yield* recordFor(session, everhourTaskId, row.day);
          const after = Option.match(before, {
            onNone: () => 0,
            onSome: (found) => (found.history === null ? null : lastHistoryId(found.history)),
          });
          yield* markPending(delta, everhourTaskId, after);
          const sent = yield* api
            .addTime(session.key, { userId: session.userId, taskId: everhourTaskId, day: row.day, seconds: delta })
            .pipe(
              Effect.as(Option.none<EverhourError>()),
              Effect.catchIf(isRefusal, (error) => Effect.succeed(Option.some(error))),
            );
          yield* settle(
            settled,
            Option.match(sent, {
              onNone: (): Outcome => ({ bookedDelta: delta, state: "synced", on: everhourTaskId, added: true }),
              onSome: (error): Outcome => ({ state: "refused", error }),
            }),
          );
          return false;
        }

        // Taking time back: off the Everhour task it was booked to. Everhour
        // cannot subtract, so the record is set. What Everhour no longer holds
        // is not taken back twice, and time added there meanwhile (seen in the
        // history) is put back on top.
        const from = yield* takeBackFrom(row, everhourTaskId, booked);
        if (from === null) {
          yield* settle(settled, { bookedDelta: delta, state: "synced" });
          return false;
        }
        const take = Math.max(delta, -from.availableS);
        const more = take !== delta;
        const record = yield* recordFor(session, from.everhourTaskId, row.day);
        if (Option.isNone(record) || record.value.seconds === 0) {
          yield* settle(settled, { bookedDelta: take, state: "synced", on: from.everhourTaskId, more });
          return more;
        }
        if (record.value.locked) {
          const reasons = record.value.lockReasons;
          const error = new EverhourError({
            reason: reasons.includes("date") ? "dateLocked" : "locked",
            message: reasons.length > 0 ? `locked (${reasons.join(", ")})` : "locked",
          });
          yield* settle(settled, { state: "refused", error });
          return false;
        }
        const target = Math.max(0, record.value.seconds + take);
        yield* markPending(take, from.everhourTaskId, record.value.history === null ? null : lastHistoryId(record.value.history));
        const updated = yield* api.setTime(session.key, record.value.id, target).pipe(
          Effect.map((result): TimeRecord | EverhourError => result),
          Effect.catchIf(isRefusal, (error) => Effect.succeed(error)),
        );
        if (updated instanceof EverhourError) {
          yield* settle(settled, { state: "refused", error: updated });
          return false;
        }
        const last = updated.history?.[updated.history.length - 1];
        const addedMeanwhile = last?.previousTime == null ? 0 : last.previousTime - record.value.seconds;
        if (addedMeanwhile > 0) yield* api.setTime(session.key, record.value.id, target + addedMeanwhile);
        yield* settle(settled, { bookedDelta: take, state: "synced", on: from.everhourTaskId, more });
        return more;
      });

      /**
       * The refused days due to be sent again, or after "Sync now" all that may
       * lift: they stay refused, and so in front of the user, until Everhour
       * takes the change.
       */
      const refusedToTry = Effect.gen(function* () {
        const all = yield* Ref.getAndSet(retryAllRefused, false);
        return yield* loadRetries({ dueBy: all ? null : yield* Clock.currentTimeMillis });
      });

      /**
       * Sends the corrections of every changed day, and of the refused days
       * when they are due again. A task whose Everhour timer runs is compared
       * with the part of linday's timer before it (Everhour's timer books the
       * rest when it stops); one whose run is being started or stopped waits
       * until it is settled.
       */
      const sendCorrections = Effect.fnUntraced(function* (session: Session) {
        const { busy, early } = runShares(yield* loadRuns());
        for (const row of [...(yield* loadDirty()), ...(yield* refusedToTry)]) {
          if (busy.has(row.taskId)) continue;
          const earlyS = early.get(`${row.taskId}|${row.day}`) ?? 0;
          // A day that matches needs no Everhour task, and no request.
          if (row.pendingDeltaS === null && correctionFor(yield* localOf(row, earlyS), row.bookedS) === 0) {
            yield* settle(row, SYNCED);
            continue;
          }
          const link = yield* linkFor(session, row.taskId);
          if (link === null || link.everhourTaskId === null) continue;
          // Time taken back from several Everhour tasks goes one task at a time.
          let more = yield* correct(session, row, link.everhourTaskId, earlyS);
          for (let turn = 0; more && turn < 10; turn++) {
            const next = yield* loadBooking({ taskId: row.taskId, day: row.day });
            if (Option.isNone(next)) break;
            more = yield* correct(session, next.value, link.everhourTaskId, earlyS);
          }
        }
      });

      const recordOutcome = Effect.fnUntraced(function* (outcome: {
        readonly syncedAtMs: number | null;
        readonly error: string | null;
      }) {
        if (outcome.syncedAtMs === null) {
          yield* run(sql`UPDATE integration_connections SET last_error = ${outcome.error}
                         WHERE integration_id = ${EVERHOUR}`);
        } else {
          yield* run(sql`UPDATE integration_connections
                         SET last_sync_at_ms = ${outcome.syncedAtMs}, last_error = ${outcome.error}
                         WHERE integration_id = ${EVERHOUR}`);
        }
        yield* invalidate(CONNECTIONS);
      }, transactional);

      const syncOnce = Effect.gen(function* () {
        const creds = yield* credentials.pipe(
          Effect.catchTag("SecretUnavailable", (error) =>
            Effect.as(recordOutcome({ syncedAtMs: null, error: error.message }), Option.none()),
          ),
        );
        if (Option.isNone(creds)) return;
        // Everhour asked to wait: the last error says so until then.
        if ((yield* Clock.currentTimeMillis) < (yield* Ref.get(holdUntil))) return;
        const session: Session = { ...creds.value, matches: new Map() };
        yield* Effect.gen(function* () {
          const notices = yield* mirrorTimers(session);
          yield* followEverhourTimer(session);
          yield* sendCorrections(session);
          yield* pull(session);
          const timeOffProblem = yield* pullTimeOff(session);
          return timeOffProblem === null ? notices : [...notices, timeOffProblem];
        }).pipe(
          Effect.matchEffect({
            onFailure: Effect.fnUntraced(function* (error) {
              if (error.retryAfterMs !== undefined) {
                yield* Ref.set(holdUntil, (yield* Clock.currentTimeMillis) + error.retryAfterMs);
              }
              yield* Ref.set(reached, Option.some(error.reason !== "unavailable"));
              yield* recordOutcome({ syncedAtMs: null, error: error.message });
            }),
            onSuccess: (notices) =>
              Effect.andThen(
                Ref.set(reached, Option.some(true)),
                Effect.flatMap(Clock.currentTimeMillis, (now) =>
                  recordOutcome({ syncedAtMs: now, error: notices.length === 0 ? null : notices.join(" ") }),
                ),
              ),
          }),
        );
      });

      const sync = oneAtATime.withPermits(1)(syncOnce).pipe(Effect.withSpan("EverhourSync.sync"));

      const syncAll = oneAtATime
        .withPermits(1)(Effect.andThen(Effect.andThen(Ref.set(timeOffAsked, null), Ref.set(retryAllRefused, true)), syncOnce))
        .pipe(Effect.withSpan("EverhourSync.syncAll"));

      /**
       * Stops Everhour's timer when linday runs it, then forgets the key. When
       * it cannot be stopped, nothing is forgotten and it fails, unless
       * `anyway`: then Everhour's timer runs on, and linday forgets its run.
       */
      const disconnectWith = (anyway: boolean) =>
        oneAtATime.withPermits(1)(
          Effect.gen(function* () {
            const runs = (yield* loadRuns()).filter((runRow) => runRow.phase === "running" || runRow.phase === "stopping");
            if (runs.length > 0) {
              const stopped = yield* Effect.gen(function* () {
                const creds = yield* credentials;
                if (Option.isNone(creds)) return;
                const session: Session = { ...creds.value, matches: new Map() };
                for (const runRow of runs) yield* stopRun(session, runRow);
              }).pipe(
                Effect.as(null),
                Effect.catch((error) => Effect.succeed(error.message)),
              );
              if (stopped !== null && !anyway) {
                return yield* new EverhourTimerNotStopped({
                  message: `Everhour's timer could not be stopped, so Everhour stays connected. (${stopped}) Try again once Everhour can be reached, or disconnect anyway and stop the timer in Everhour yourself.`,
                });
              }
            }
            yield* Effect.gen(function* () {
              yield* run(sql`DELETE FROM everhour_timer_runs`);
              yield* run(sql`DELETE FROM integration_connections WHERE integration_id = ${EVERHOUR}`);
              yield* invalidate([...CONNECTIONS, ...RUNS]);
            }).pipe(transactional);
            // Without the connection nothing keeps Everhour's time off current.
            yield* commands
              .execute({ _tag: "ReplaceTimeOff", source: EVERHOUR, ...ALL_DAYS, entries: [] }, origin)
              .pipe(Effect.ignore);
            yield* Ref.set(timeOffAsked, null);
            yield* Ref.set(holdUntil, 0);
          }),
        );

      const disconnect = disconnectWith(false).pipe(Effect.withSpan("EverhourSync.disconnect"));
      // Never refused: a timer that cannot be stopped is left running.
      const disconnectAnyway = disconnectWith(true).pipe(Effect.orDie, Effect.withSpan("EverhourSync.disconnectAnyway"));

      const start = Effect.gen(function* () {
        if (yield* Ref.getAndSet(started, true)) return;
        const next = Queue.take(wake).pipe(Effect.timeoutOption(POLL));
        yield* Effect.forkIn(Effect.forever(Effect.andThen(sync, next)), scope);
      }).pipe(Effect.withSpan("EverhourSync.start"));

      // What talks to Everhour and then writes runs to its end, even when the
      // caller is interrupted, so what Everhour was told is written down here
      // (`connect` and `readHistory` too). Not `start`'s own loop, which ends
      // with the app.
      return EverhourSync.of({
        connection,
        connect,
        disconnect: toTheEnd(disconnect),
        disconnectAnyway: toTheEnd(disconnectAnyway),
        sync: toTheEnd(sync),
        syncAll: toTheEnd(syncAll),
        start,
        requestSync,
        searchTasks,
        taskLink,
        chooseTask,
        clearTask,
        attention,
        status,
        resolve,
        readHistory,
      });
    }),
  );
}
