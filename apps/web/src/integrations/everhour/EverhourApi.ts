import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { TimeOffEntry } from "@linday/shared";
import type { EverhourTaskRef, HistoryEntry } from "./plan";
import { ownTimeOff } from "./timeOff";

/*
 * Everhour's REST API, the calls linday needs. Behaviour checked against
 * api.everhour.com on 2026-11-12: `POST /time` adds to the record of that
 * task and day (it does not replace it, whatever the docs say), `PUT
 * /time/{id}` sets it, a locked record answers 400 "This time is locked", and
 * a wrong key answers 403. Results come back normalized. Checked on
 * 2026-11-29: adding to a day the team's policy has closed answers 400
 * "Bad Request" with the reason in `errors.date` ("too old for editing"), and
 * a record says why it is locked in `lockReasons` (`date`, `completed_task`).
 */

/** The longest wait a `Retry-After` is taken for; a longer one is waited in turns. */
const RETRY_AFTER_LONGEST_MS = 60 * 60_000;

const EVERHOUR_API_URL = "https://api.everhour.com";

interface EverhourUser {
  readonly id: number;
  readonly name: string;
  readonly teamName: string;
}

/** One user's time on one task and day. */
export interface TimeRecord {
  readonly id: number;
  readonly taskId: string | null;
  readonly taskName: string | null;
  readonly day: string;
  readonly seconds: number;
  readonly locked: boolean;
  /** Why it is locked, as Everhour names it: `date` (the team's policy closed the day), `completed_task`, ... */
  readonly lockReasons: ReadonlyArray<string>;
  /** `null`: the answer had none, so what the record went through is not known (not: nothing). */
  readonly history: ReadonlyArray<HistoryEntry & { readonly previousTime: number | null }> | null;
}

/** The user's running Everhour timer. */
export interface RunningTimer {
  readonly taskId: string;
  readonly taskName: string | null;
  /** UTC, `YYYY-MM-DD HH:mm:ss`; identifies the run. */
  readonly startedAt: string;
}

/**
 * `unauthorized`: the key is wrong or revoked (401, or 403 to `/users/me`,
 * which any valid key may read). `forbidden`: a 403 elsewhere: the key may
 * have been revoked since, or the user's role may not do this. `dateLocked`: the team's
 * policy closed the day for changes; days only get older, so it stays so.
 * `locked`: the time is locked for another reason (a completed task, an
 * approved timesheet), or one not told. `rejected`:
 * Everhour refused the request for another reason. `unavailable`: network,
 * rate limit or server trouble, worth retrying later; a write may or may not
 * have happened. `invalidResponse`: an answer this client does not understand.
 */
export class EverhourError extends Schema.TaggedError<EverhourError>()("EverhourError", {
  reason: Schema.Literals(["unauthorized", "forbidden", "dateLocked", "locked", "rejected", "unavailable", "invalidResponse"]),
  message: Schema.String,
  /** The HTTP status of an answer Everhour gave, if any. */
  status: Schema.optional(Schema.Number),
  /** How long Everhour asked to wait before the next request (429 with `Retry-After`). */
  retryAfterMs: Schema.optional(Schema.Number),
}) {}

/** Whether Everhour refused the user access to this, rather than failing: 403 or 404. */
export const isNoAccess = (error: EverhourError) => error.status === 403 || error.status === 404;

/** Everhour refused the request itself; sending it again as it is changes nothing for now. */
export const isRefusal = (error: EverhourError) =>
  error.reason === "dateLocked" || error.reason === "locked" || error.reason === "rejected";

/**
 * The wait a `Retry-After` header asks for, in milliseconds: delta seconds or
 * an HTTP date. `null` without a header or one that is neither; never more
 * than an hour, never less than nothing.
 */
export const retryAfterMs = (header: string | undefined, nowMs: number): number | null => {
  const value = header?.trim() ?? "";
  if (value === "") return null;
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Option.match(DateTime.make(value), { onNone: () => null, onSome: (at) => DateTime.toEpochMillis(at) - nowMs });
  return ms === null || Number.isNaN(ms) ? null : Math.min(RETRY_AFTER_LONGEST_MS, Math.max(0, ms));
};

const minutesOf = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

export type EverhourKey = Redacted.Redacted<string>;

export class EverhourApi extends Context.Service<
  EverhourApi,
  {
    me(key: EverhourKey): Effect.Effect<EverhourUser, EverhourError>;
    /** Tasks whose name contains `query`, closed ones included. */
    searchTasks(key: EverhourKey, query: string): Effect.Effect<ReadonlyArray<EverhourTaskRef>, EverhourError>;
    /** The user's records of the days `from` to `to`, both included. */
    records(key: EverhourKey, userId: number, from: string, to: string): Effect.Effect<ReadonlyArray<TimeRecord>, EverhourError>;
    /**
     * The user's approved time off that touches the days `from` to `to`. Everhour
     * answers with the whole team's; only the user's own rows are read.
     */
    timeOff(
      key: EverhourKey,
      userId: number,
      from: string,
      to: string,
    ): Effect.Effect<ReadonlyArray<TimeOffEntry>, EverhourError>;
    /** Adds `seconds` to the user's record of that task and day, creating it if needed. */
    addTime(
      key: EverhourKey,
      entry: { readonly userId: number; readonly taskId: string; readonly day: string; readonly seconds: number },
    ): Effect.Effect<TimeRecord, EverhourError>;
    /** Sets a record to `seconds`. */
    setTime(key: EverhourKey, recordId: number, seconds: number): Effect.Effect<TimeRecord, EverhourError>;
    readonly currentTimer: (key: EverhourKey) => Effect.Effect<Option.Option<RunningTimer>, EverhourError>;
    /** Starts a timer for `day` (the user's local date); Everhour stops and books a running one first. */
    startTimer(key: EverhourKey, taskId: string, day: string): Effect.Effect<RunningTimer, EverhourError>;
    /** Stops the running timer; Everhour books it to the day it started. */
    stopTimer(key: EverhourKey): Effect.Effect<void, EverhourError>;
  }
>()("linday/integrations/EverhourApi") {
  static readonly layer = Layer.effect(
    EverhourApi,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      const call = Effect.fnUntraced(function* <S extends Schema.Constraint>(
        key: EverhourKey,
        request: HttpClientRequest.HttpClientRequest,
        result: S,
      ): Effect.fn.Return<S["Type"], EverhourError, S["DecodingServices"]> {
        const response = yield* request.pipe(
          HttpClientRequest.prependUrl(EVERHOUR_API_URL),
          HttpClientRequest.setHeaders({ "x-api-key": Redacted.value(key), "x-accept-version": "1.2" }),
          client.execute,
          // Everhour's CORS answer allows no trace headers (`b3`, `traceparent`):
          // with them, the browser blocks every request after the preflight.
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.mapError(
            (error) =>
              new EverhourError({
                reason: "unavailable",
                message: `Everhour could not be reached. Check your connection, VPN or firewall. (${error.message})`,
              }),
          ),
        );
        const json = yield* response.json.pipe(Effect.orElseSucceed(() => null));
        const status = response.status;
        if (status === 401) {
          return yield* new EverhourError({
            reason: "unauthorized",
            status,
            message:
              "Everhour did not accept the API key. Copy it again from Everhour (Settings, My profile), then disconnect and connect with it.",
          });
        }
        if (status === 403) {
          return yield* new EverhourError({
            reason: "forbidden",
            status,
            message:
              "Everhour denied access (403). If your API key was changed or revoked, disconnect and connect with the new one; otherwise your Everhour role does not allow this.",
          });
        }
        if (status === 429) {
          const waitMs = retryAfterMs(response.headers["retry-after"], yield* Clock.currentTimeMillis);
          return yield* new EverhourError({
            reason: "unavailable",
            status,
            ...(waitMs === null ? {} : { retryAfterMs: waitMs }),
            message:
              waitMs === null
                ? "Everhour asks Linday to send fewer requests (429). Linday tries again later."
                : `Everhour asks Linday to send fewer requests (429). Linday tries again in ${minutesOf(waitMs)} min.`,
          });
        }
        if (status >= 500) {
          return yield* new EverhourError({ reason: "unavailable", status, message: `Everhour is not available (${status}).` });
        }
        if (status >= 400) {
          return yield* errorOf(status, json);
        }
        return yield* Schema.decodeUnknownEffect(result)(json).pipe(
          Effect.mapError((error) => new EverhourError({ reason: "invalidResponse", message: error.message })),
        );
      });

      return EverhourApi.of({
        me: Effect.fn("EverhourApi.me")(function* (key: EverhourKey) {
          // Any valid key may read its own user: a 403 here is a wrong key, as Everhour answers one.
          const user = yield* call(key, HttpClientRequest.get("/users/me"), UserNode).pipe(
            Effect.mapError((error) =>
              error.reason === "forbidden"
                ? new EverhourError({ reason: "unauthorized", status: 403, message: "Everhour did not accept the API key." })
                : error,
            ),
          );
          return { id: user.id, name: user.name, teamName: user.team?.name ?? "" };
        }),
        searchTasks: Effect.fn("EverhourApi.searchTasks")(function* (key: EverhourKey, query: string) {
          const tasks = yield* call(
            key,
            HttpClientRequest.get("/tasks/search").pipe(
              HttpClientRequest.setUrlParams({ query, limit: "50", searchInClosed: "true" }),
            ),
            Schema.Array(TaskNode),
          );
          return tasks.map((task) => ({ id: task.id, name: task.name, open: (task.status ?? "open") === "open" }));
        }),
        records: Effect.fn("EverhourApi.records")(function* (key: EverhourKey, userId: number, from: string, to: string) {
          const records = yield* call(
            key,
            HttpClientRequest.get(`/users/${userId}/time`).pipe(HttpClientRequest.setUrlParams({ from, to, limit: "1000" })),
            Schema.Array(RecordNode),
          );
          return records.map(normalizeRecord);
        }),
        timeOff: Effect.fn("EverhourApi.timeOff")(function* (key: EverhourKey, userId: number, from: string, to: string) {
          const rows = yield* call(
            key,
            HttpClientRequest.get("/resource-planner/assignments").pipe(
              HttpClientRequest.setUrlParams({ type: "time-off", from, to }),
            ),
            Schema.Array(Schema.Unknown),
          );
          return yield* Option.match(ownTimeOff(rows, userId), {
            onNone: () => new EverhourError({ reason: "invalidResponse", message: "Everhour's time off could not be read." }),
            onSome: (entries) => Effect.succeed(entries),
          });
        }),
        addTime: Effect.fn("EverhourApi.addTime")(function* (key, entry) {
          const record = yield* call(
            key,
            HttpClientRequest.post("/time").pipe(
              HttpClientRequest.bodyJsonUnsafe({ task: entry.taskId, date: entry.day, user: entry.userId, time: entry.seconds }),
            ),
            RecordNode,
          );
          return normalizeRecord(record);
        }),
        setTime: Effect.fn("EverhourApi.setTime")(function* (key: EverhourKey, recordId: number, seconds: number) {
          const record = yield* call(
            key,
            HttpClientRequest.put(`/time/${recordId}`).pipe(HttpClientRequest.bodyJsonUnsafe({ time: seconds })),
            RecordNode,
          );
          return normalizeRecord(record);
        }),
        currentTimer: Effect.fn("EverhourApi.currentTimer")(function* (key: EverhourKey) {
          const timer = yield* call(key, HttpClientRequest.get("/timers/current"), TimerNode);
          return timer.status === "active" && timer.task != null && timer.startedAt != null
            ? Option.some({ taskId: timer.task.id, taskName: timer.task.name ?? null, startedAt: timer.startedAt })
            : Option.none();
        }),
        startTimer: Effect.fn("EverhourApi.startTimer")(function* (key: EverhourKey, taskId: string, day: string) {
          const timer = yield* call(
            key,
            HttpClientRequest.post("/timers").pipe(HttpClientRequest.bodyJsonUnsafe({ task: taskId, userDate: day })),
            TimerNode,
          );
          if (timer.status !== "active" || timer.task == null || timer.startedAt == null) {
            return yield* new EverhourError({ reason: "invalidResponse", message: "Everhour did not start the timer." });
          }
          return { taskId: timer.task.id, taskName: timer.task.name ?? null, startedAt: timer.startedAt };
        }),
        stopTimer: Effect.fn("EverhourApi.stopTimer")(function* (key: EverhourKey) {
          yield* call(key, HttpClientRequest.delete("/timers/current"), Schema.Unknown);
        }),
      });
    }),
  );

  /** The API over the browser's `fetch`. */
  static readonly live = EverhourApi.layer.pipe(Layer.provide(FetchHttpClient.layer));
}

const ErrorBody = Schema.Struct({
  message: Schema.String,
  /** Per field, for a request Everhour finds invalid; its `message` is then only "Bad Request". */
  errors: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
});

/** The error of a refused request (4xx other than 401 and 403), with Everhour's own words. */
export const errorOf = (status: number, json: unknown): EverhourError => {
  const body = Schema.decodeUnknownOption(ErrorBody)(json);
  if (Option.isNone(body)) return new EverhourError({ reason: "rejected", status, message: `HTTP ${status}` });
  const fields = Object.entries(body.value.errors ?? {}).flatMap(([field, text]) =>
    typeof text === "string" ? [{ field, text }] : [],
  );
  const onDate = fields.find((entry) => entry.field === "date");
  if (onDate !== undefined) return new EverhourError({ reason: "dateLocked", status, message: onDate.text });
  const message = fields.length > 0 ? fields.map((entry) => entry.text).join(" ") : body.value.message;
  return new EverhourError({ reason: /locked/i.test(message) ? "locked" : "rejected", status, message });
};

const UserNode = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  team: Schema.optional(Schema.NullOr(Schema.Struct({ name: Schema.String }))),
});

const TaskNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
});

const TaskRefNode = Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.NullOr(Schema.String)) });

const HistoryNode = Schema.Struct({
  id: Schema.Number,
  action: Schema.String,
  time: Schema.Number,
  createdAt: Schema.String,
  createdBy: Schema.Number,
  previousTime: Schema.optional(Schema.NullOr(Schema.Number)),
});

const RecordNode = Schema.Struct({
  id: Schema.Number,
  time: Schema.Number,
  date: Schema.String,
  isLocked: Schema.optional(Schema.NullOr(Schema.Boolean)),
  lockReasons: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  task: Schema.optional(Schema.NullOr(TaskRefNode)),
  history: Schema.optional(Schema.NullOr(Schema.Array(HistoryNode))),
});

export const normalizeRecord = (record: typeof RecordNode.Type): TimeRecord => ({
  id: record.id,
  taskId: record.task?.id ?? null,
  taskName: record.task?.name ?? null,
  day: record.date,
  seconds: record.time,
  locked: record.isLocked === true,
  lockReasons: record.lockReasons ?? [],
  history:
    (record.history ?? null)?.map((entry) => ({
      id: entry.id,
      action: entry.action,
      time: entry.time,
      createdAt: entry.createdAt,
      createdBy: entry.createdBy,
      previousTime: entry.previousTime ?? null,
    })) ?? null,
});

const TimerNode = Schema.Struct({
  status: Schema.String,
  startedAt: Schema.optional(Schema.NullOr(Schema.String)),
  task: Schema.optional(Schema.NullOr(TaskRefNode)),
});
