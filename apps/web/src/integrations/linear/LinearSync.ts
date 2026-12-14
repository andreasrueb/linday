import { TaskPresence, TaskStatus } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { resumeLinear } from "@/data/linkBackup";
import { Commands } from "@/data/Commands";
import { findAll, findOne, run } from "@/data/rows";
import type { TableName } from "@/data/schema";
import { toTheEnd, writeTransaction } from "@/data/transaction";
import { SealedSecret, type SecretUnavailable, SecretVault, sealForConnection } from "@/data/secrets";
import { interruptIfReplaced, StorageGuard } from "@/data/StorageGuard";
import { LinearApi, LinearError, type LinearKey, LinearStartedState, LinearTeam, RATE_LIMIT_BACKOFF_MS } from "./LinearApi";
import {
  type HandOffChoice,
  HandOffChoices,
  LINEAR,
  type Link,
  LinkState,
  type LocalTask,
  PointMinutes,
  planFollow,
  planSync,
  RemoteSnapshot,
  type SyncStep,
  taskIdOf,
} from "./plan";

const origin = { _tag: "Integration", integrationId: LINEAR } as const;

const LinearSettings = Schema.Struct({
  viewerId: Schema.String,
  viewerName: Schema.String,
  organizationName: Schema.String,
  /** Teams whose unassigned issues count as mine. */
  unassignedTeamIds: Schema.Array(Schema.String),
  /** The hand-off chosen per team; missing in settings saved before it, and for teams left automatic. */
  handOff: Schema.optionalKey(HandOffChoices),
  /** What a point of an issue's estimate is worth in minutes, per team; missing for teams without a rule. */
  pointMinutes: Schema.optionalKey(PointMinutes),
});
type LinearSettings = typeof LinearSettings.Type;
const SettingsJson = Schema.fromJsonString(LinearSettings);
const RemoteJson = Schema.fromJsonString(RemoteSnapshot);

const ConnectionRow = Schema.Struct({
  settings: SettingsJson,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});

/** The connection as the settings page shows it; never includes the key. */
export const LinearConnection = Schema.Struct({
  ...LinearSettings.fields,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});
export type LinearConnection = typeof LinearConnection.Type;

/** A team with its `started` states in order, for choosing where work ends. */
export const LinearTeamStates = Schema.Struct({ ...LinearTeam.fields, startedStates: Schema.Array(LinearStartedState) });
export type LinearTeamStates = typeof LinearTeamStates.Type;

const LinkRow = Schema.Struct({
  taskId: Schema.String,
  externalId: Schema.String,
  state: LinkState,
  remote: RemoteJson,
});

/** What a task shows about its Linear issue. */
export const TaskLink = Schema.Struct({ state: LinkState, remote: RemoteSnapshot });
export type TaskLink = typeof TaskLink.Type;

const TaskRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: TaskStatus,
  runningSinceMs: Schema.NullOr(Schema.Int),
  entryCount: Schema.Int,
  presence: TaskPresence,
  estimateMinutes: Schema.NullOr(Schema.Int),
});

const Ids = Schema.Array(Schema.String);

const CONNECTIONS: ReadonlyArray<TableName> = ["integration_connections"];
const LINKS: ReadonlyArray<TableName> = ["integration_task_links"];

/**
 * The Linear integration, read-only: it pulls issues and writes local tasks
 * through `Commands` with the Linear origin, never anything to Linear.
 */
export class LinearSync extends Context.Service<
  LinearSync,
  {
    readonly connection: Effect.Effect<Option.Option<LinearConnection>>;
    /** Checks the key with Linear, then stores it through the `SecretVault`. */
    connect(apiKey: string): Effect.Effect<void, LinearError | SecretUnavailable>;
    /** The teams the stored key can see, with their started states. */
    readonly teams: Effect.Effect<ReadonlyArray<LinearTeamStates>, LinearError | SecretUnavailable>;
    setUnassignedTeams(teamIds: ReadonlyArray<string>): Effect.Effect<void>;
    /** Where work ends in a team: a choice, or `null` for automatic. */
    setHandOff(teamId: string, choice: HandOffChoice | null): Effect.Effect<void>;
    /** What one point of an estimate is worth in a team, in minutes; `null` for no rule. */
    setPointMinutes(teamId: string, minutes: number | null): Effect.Effect<void>;
    /**
     * Pulls issues and applies them. Never fails: problems are stored as the
     * connection's last error. Does nothing when not connected or while
     * another sync runs, or while Linear asked to wait after a rate limit;
     * stops applying once the connection is gone. After an
     * import or reset it is interrupted and writes nothing.
     */
    readonly sync: Effect.Effect<void>;
    /** Forgets the key and the links, after a running sync; the tasks stay as local tasks. */
    readonly disconnect: Effect.Effect<void>;
    link(taskId: string): Effect.Effect<Option.Option<TaskLink>>;
    /** Issue keys (`ENG-58`) of linked tasks, by task id. */
    readonly linkedKeys: Effect.Effect<ReadonlyMap<string, string>>;
    /**
     * Takes in the issues with these keys that are not linked yet, as booked
     * tasks: another integration has time on them. Keys without an issue are
     * skipped; does nothing when not connected.
     */
    follow(identifiers: ReadonlyArray<string>): Effect.Effect<void, LinearError | SecretUnavailable>;
  }
>()("linday/integrations/LinearSync") {
  static readonly layer = Layer.effect(
    LinearSync,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const api = yield* LinearApi;
      const vault = yield* SecretVault;
      const commands = yield* Commands;
      const reactivity = yield* Reactivity.Reactivity;
      const { replaced } = yield* StorageGuard;
      const oneAtATime = yield* Semaphore.make(1);
      /** Until when Linear asked to be left alone after a rate limit, in ms. */
      const quietUntil = yield* Ref.make(0);
      const backingOff = Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Effect.map(Ref.get(quietUntil), (until) => now < until),
      );
      /** Notes a rate limit, so no request goes out before Linear's wait is over. */
      const noteLimit = (error: LinearError | SecretUnavailable) =>
        error._tag === "LinearError" && error.reason === "rateLimited"
          ? Effect.flatMap(Clock.currentTimeMillis, (now) =>
              Ref.set(quietUntil, now + (error.retryAfterMs ?? RATE_LIMIT_BACKOFF_MS)),
            )
          : Effect.void;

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
          sql`SELECT settings, last_sync_at_ms, last_error FROM integration_connections WHERE integration_id = ${LINEAR}`,
      });
      const loadSecret = findOne({
        Request: Schema.Void,
        Result: SealedSecret,
        execute: () => sql`SELECT scheme, secret AS value FROM integration_secrets WHERE integration_id = ${LINEAR}`,
      });
      const loadLinks = findAll({
        Request: Schema.Void,
        Result: LinkRow,
        execute: () =>
          sql`SELECT task_id, external_id, state, remote FROM integration_task_links WHERE integration_id = ${LINEAR}`,
      });
      const loadLink = findOne({
        Request: Schema.String,
        Result: LinkRow,
        execute: (taskId) => sql`
          SELECT task_id, external_id, state, remote FROM integration_task_links
          WHERE integration_id = ${LINEAR} AND task_id = ${taskId}`,
      });
      const loadTasks = findAll({
        Request: Ids,
        Result: TaskRow,
        execute: (ids) =>
          sql`SELECT id, title, description, status, running_since_ms, presence, estimate_minutes,
                     (SELECT COUNT(*) FROM time_entries e WHERE e.task_id = tasks.id) AS entry_count
              FROM tasks WHERE id IN ${sql.in(ids)}`,
      });
      const encodeSettings = (settings: LinearSettings) => Schema.encodeEffect(SettingsJson)(settings).pipe(Effect.orDie);
      const encodeRemote = (remote: RemoteSnapshot) => Schema.encodeEffect(RemoteJson)(remote).pipe(Effect.orDie);

      const connection = Effect.gen(function* () {
        return Option.map(
          yield* loadConnection(),
          (row): LinearConnection => ({ ...row.settings, lastSyncAtMs: row.lastSyncAtMs, lastError: row.lastError }),
        );
      }).pipe(Effect.withSpan("LinearSync.connection"));

      const connect = Effect.fn("LinearSync.connect")(function* (apiKey: string) {
        const key = Redacted.make(apiKey.trim());
        // Bound only the external waits. Once the transaction starts it must finish.
        const viewer = yield* Effect.timeoutOrElse(api.viewer(key), {
          duration: "15 seconds",
          orElse: () =>
            Effect.fail(
              new LinearError({
                reason: "unavailable",
                message: "Linear took too long to verify the key. Check your connection and try again.",
              }),
            ),
        });
        const sealed = yield* sealForConnection(vault, key);
        yield* Effect.gen(function* () {
          const previous = yield* loadConnection();
          if (Option.isSome(previous) && previous.value.settings.viewerId !== viewer.id) {
            return yield* new LinearError({
              reason: "forbidden",
              message: "This key belongs to another Linear account. Disconnect the current account before switching.",
            });
          }
          const settings = yield* encodeSettings({
            viewerId: viewer.id,
            viewerName: viewer.name,
            organizationName: viewer.organizationName,
            ...Option.match(previous, {
              onNone: () => ({ unassignedTeamIds: [] }),
              onSome: ({ settings }) => ({
                unassignedTeamIds: settings.unassignedTeamIds,
                ...(settings.handOff === undefined ? {} : { handOff: settings.handOff }),
                ...(settings.pointMinutes === undefined ? {} : { pointMinutes: settings.pointMinutes }),
              }),
            }),
          });
          yield* run(sql`
            INSERT INTO integration_connections (integration_id, settings) VALUES (${LINEAR}, ${settings})
            ON CONFLICT (integration_id) DO UPDATE SET settings = excluded.settings, last_error = NULL`);
          yield* run(sql`
            INSERT INTO integration_secrets (integration_id, scheme, secret)
            VALUES (${LINEAR}, ${sealed.scheme}, ${sealed.value})
            ON CONFLICT (integration_id) DO UPDATE SET scheme = excluded.scheme, secret = excluded.secret`);
          yield* resumeLinear(sql);
          yield* invalidate(LINKS);
          yield* invalidate(CONNECTIONS);
        }).pipe(transactional);
      }, toTheEnd);

      const teams = Effect.gen(function* () {
        const secret = yield* loadSecret();
        if (Option.isNone(secret)) return [];
        const key = yield* vault.open(secret.value);
        const all = yield* api.teams(key);
        const states =
          all.length === 0
            ? []
            : yield* api.startedStates(
                key,
                all.map((team) => team.id),
              );
        return [...all]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map(
            (team): LinearTeamStates => ({
              ...team,
              startedStates: states.filter((state) => state.teamId === team.id).sort((a, b) => a.position - b.position),
            }),
          );
      }).pipe(Effect.withSpan("LinearSync.teams"));

      const setHandOff = Effect.fn("LinearSync.setHandOff")(function* (teamId: string, choice: HandOffChoice | null) {
        const current = yield* loadConnection();
        if (Option.isNone(current)) return;
        const { [teamId]: _previous, ...others } = current.value.settings.handOff ?? {};
        const handOff = choice === null ? others : { ...others, [teamId]: choice };
        const settings = yield* encodeSettings({ ...current.value.settings, handOff });
        yield* Effect.gen(function* () {
          yield* run(sql`UPDATE integration_connections SET settings = ${settings} WHERE integration_id = ${LINEAR}`);
          yield* invalidate(CONNECTIONS);
        }).pipe(transactional);
      });

      // Read and written in one transaction, so two teams saved one after the other both stay.
      const setPointMinutes = Effect.fn("LinearSync.setPointMinutes")(function* (teamId: string, minutes: number | null) {
        yield* Effect.gen(function* () {
          const current = yield* loadConnection();
          if (Option.isNone(current)) return;
          const { [teamId]: _previous, ...others } = current.value.settings.pointMinutes ?? {};
          const pointMinutes = minutes === null ? others : { ...others, [teamId]: minutes };
          const settings = yield* encodeSettings({ ...current.value.settings, pointMinutes });
          yield* run(sql`UPDATE integration_connections SET settings = ${settings} WHERE integration_id = ${LINEAR}`);
          yield* invalidate(CONNECTIONS);
        }).pipe(transactional);
      });

      const setUnassignedTeams = Effect.fn("LinearSync.setUnassignedTeams")(function* (teamIds: ReadonlyArray<string>) {
        const current = yield* loadConnection();
        if (Option.isNone(current)) return;
        const settings = yield* encodeSettings({ ...current.value.settings, unassignedTeamIds: [...new Set(teamIds)] });
        yield* Effect.gen(function* () {
          yield* run(sql`UPDATE integration_connections SET settings = ${settings} WHERE integration_id = ${LINEAR}`);
          yield* invalidate(CONNECTIONS);
        }).pipe(transactional);
      });

      const recordOutcome = Effect.fnUntraced(function* (outcome: {
        readonly syncedAtMs: number | null;
        readonly error: string | null;
      }) {
        if (outcome.syncedAtMs === null) {
          yield* run(sql`UPDATE integration_connections SET last_error = ${outcome.error}
                         WHERE integration_id = ${LINEAR}`);
        } else {
          yield* run(sql`UPDATE integration_connections
                         SET last_sync_at_ms = ${outcome.syncedAtMs}, last_error = ${outcome.error}
                         WHERE integration_id = ${LINEAR}`);
        }
        yield* invalidate(CONNECTIONS);
      }, transactional);

      /**
       * One issue's commands and its link, together or not at all. Nothing
       * when the connection is gone meanwhile (`false`), so a late step cannot
       * bring back links a disconnect removed.
       */
      const applyStep = Effect.fnUntraced(function* (step: SyncStep) {
        if (Option.isNone(yield* loadConnection())) return false;
        yield* commands.executeAll(step.commands, origin);
        if (step.link?._tag === "Remove") {
          yield* run(sql`DELETE FROM integration_task_links
                         WHERE integration_id = ${LINEAR} AND task_id = ${step.taskId}`);
          yield* invalidate(LINKS);
        } else if (step.link?._tag === "Put") {
          const remote = yield* encodeRemote(step.link.remote);
          yield* run(sql`
            INSERT INTO integration_task_links ${sql.insert({
              integrationId: LINEAR,
              taskId: step.taskId,
              externalId: step.issueId,
              remote,
              state: "linked",
            })}
            ON CONFLICT (integration_id, task_id) DO UPDATE SET remote = excluded.remote, state = excluded.state`);
          yield* invalidate(LINKS);
        }
        return true;
      }, transactional);

      /** Fetches everything first, so a failed request changes nothing; then applies issue by issue. */
      const pull = Effect.fnUntraced(function* (settings: LinearSettings, key: LinearKey) {
        const links: Link[] = [...(yield* loadLinks())];
        const candidates = yield* api.candidates(key, settings.unassignedTeamIds);
        const taskIds = [...new Set([...links.map((link) => link.taskId), ...candidates.map((issue) => taskIdOf(issue.id))])];
        const tasks = new Map<string, LocalTask>(
          (taskIds.length === 0 ? [] : yield* loadTasks(taskIds)).map((row) => [
            row.id,
            {
              title: row.title,
              description: row.description,
              status: row.status,
              running: row.runningSinceMs !== null,
              tracked: row.runningSinceMs !== null || row.entryCount > 0,
              presence: row.presence,
              estimateMinutes: row.estimateMinutes,
            },
          ]),
        );
        // Deleted tasks stay deleted: their issues are not followed.
        const followed = links.filter((link) => tasks.has(link.taskId));
        const linkedIssues = yield* api.issues(
          key,
          followed.map((link) => link.externalId),
        );
        const teamIds = [...new Set([...candidates, ...linkedIssues].map((issue) => issue.teamId))];
        const startedStates = yield* api.startedStates(key, teamIds);

        const steps = planSync({
          viewerId: settings.viewerId,
          unassignedTeamIds: settings.unassignedTeamIds,
          candidates,
          linkedIssues,
          startedStates,
          handOff: settings.handOff ?? {},
          pointMinutes: settings.pointMinutes ?? {},
          links,
          tasks,
        });
        const refused: string[] = [];
        for (const step of steps) {
          const applied = yield* applyStep(step).pipe(
            Effect.catchTag("CommandRejected", (error) =>
              Effect.sync(() => {
                refused.push(`${step.identifier} (${error.reason._tag})`);
                return true;
              }),
            ),
          );
          if (!applied) break;
        }
        return refused;
      });

      const syncOnce = Effect.gen(function* () {
        const current = yield* loadConnection();
        const secret = yield* loadSecret();
        if (Option.isNone(current) || Option.isNone(secret)) return;
        // The last error still says when it tries again.
        if (yield* backingOff) return;
        yield* vault.open(secret.value).pipe(
          Effect.flatMap((key) => pull(current.value.settings, key)),
          Effect.matchEffect({
            onFailure: (error) => Effect.andThen(noteLimit(error), recordOutcome({ syncedAtMs: null, error: error.message })),
            onSuccess: (refused) =>
              Effect.flatMap(Clock.currentTimeMillis, (now) =>
                recordOutcome({
                  syncedAtMs: now,
                  error: refused.length === 0 ? null : `Could not apply ${refused.join(", ")}.`,
                }),
              ),
          }),
        );
      });

      const sync = oneAtATime.withPermitsIfAvailable(1)(syncOnce).pipe(Effect.asVoid, Effect.withSpan("LinearSync.sync"));

      // Waits for a running sync, which would otherwise write links after this.
      const disconnect = oneAtATime
        .withPermits(1)(
          Effect.gen(function* () {
            yield* run(sql`DELETE FROM integration_task_links WHERE integration_id = ${LINEAR}`);
            yield* run(sql`DELETE FROM integration_connections WHERE integration_id = ${LINEAR}`);
            yield* invalidate([...CONNECTIONS, ...LINKS]);
          }).pipe(transactional),
        )
        .pipe(Effect.withSpan("LinearSync.disconnect"));

      const link = Effect.fn("LinearSync.link")(function* (taskId: string) {
        return Option.map(yield* loadLink(taskId), (row): TaskLink => ({ state: row.state, remote: row.remote }));
      });

      const linkedKeys = Effect.gen(function* () {
        const rows = yield* loadLinks();
        return new Map(rows.filter((row) => row.state === "linked").map((row) => [row.taskId, row.remote.identifier]));
      }).pipe(Effect.withSpan("LinearSync.linkedKeys"));

      const follow = Effect.fn("LinearSync.follow")(
        function* (identifiers: ReadonlyArray<string>) {
          const current = yield* loadConnection();
          const secret = yield* loadSecret();
          if (Option.isNone(current) || Option.isNone(secret)) return;
          // Not now: the time stays under Everhour's name until a later pull asks again.
          if (yield* backingOff) return;
          const links: Link[] = [...(yield* loadLinks())];
          const known = new Set(links.map((link) => link.remote.identifier));
          const wanted = [...new Set(identifiers)].filter((identifier) => !known.has(identifier));
          if (wanted.length === 0) return;
          const key = yield* vault.open(secret.value);
          const issues = yield* api.issuesByKey(key, wanted).pipe(Effect.tapError(noteLimit));
          if (issues.length === 0) return;
          const startedStates = yield* api
            .startedStates(key, [...new Set(issues.map((issue) => issue.teamId))])
            .pipe(Effect.tapError(noteLimit));
          const tasks = new Map<string, LocalTask>(
            (yield* loadTasks(issues.map((issue) => taskIdOf(issue.id)))).map((row) => [
              row.id,
              {
                title: row.title,
                description: row.description,
                status: row.status,
                running: row.runningSinceMs !== null,
                tracked: row.runningSinceMs !== null || row.entryCount > 0,
                presence: row.presence,
                estimateMinutes: row.estimateMinutes,
              },
            ]),
          );
          const handOff = current.value.settings.handOff ?? {};
          for (const step of planFollow({ issues, startedStates, handOff, links, tasks })) {
            const applied = yield* applyStep(step).pipe(Effect.catchTag("CommandRejected", () => Effect.succeed(true)));
            if (!applied) break;
          }
        },
        // Never beside a sync, which reads and writes the same links.
        (effect) => oneAtATime.withPermits(1)(effect),
        toTheEnd,
      );

      // What talks to Linear and then writes runs to its end, even when the
      // caller is interrupted, so pulled issues are written down (`connect` too).
      return LinearSync.of({
        connection,
        connect,
        teams,
        setUnassignedTeams,
        setHandOff,
        setPointMinutes,
        sync: toTheEnd(sync),
        disconnect,
        link,
        linkedKeys,
        follow,
      });
    }),
  );
}
