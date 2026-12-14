import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { run } from "@/data/rows";
import { toTheEnd } from "@/data/transaction";
import type { SecretUnavailable } from "@/data/secrets";
import { makeBookings } from "./bookings";
import { makeConnection } from "./connection";
import { makeContext, type Session } from "./context";
import { makeCorrections } from "./corrections";
import type { EverhourError } from "./EverhourApi";
import { makeHistoryImport } from "./historyImport";
import { makeLinks } from "./links";
import type {
  EverhourAttention,
  EverhourConnection,
  EverhourDesktopOnly,
  EverhourImport,
  EverhourImportRefused,
  EverhourImports,
  EverhourOtherAccount,
  EverhourTaskLink,
  EverhourTimerNotStopped,
  ImportPreview,
  ImportStarted,
} from "./model";
import { EVERHOUR, type EverhourTaskRef } from "./plan";
import { makePull } from "./pull";
import type { EverhourStatus } from "./status";
import { CONNECTIONS } from "./store";
import { makeTimeOffSync } from "./timeOffSync";
import { makeTimers } from "./timers";
import { makeViews } from "./views";

/*
 * The Everhour integration (desktop app only). Everhour is the source of
 * truth for time; linday drives its timer and shows its totals. Each sync
 * runs, in this order:
 *
 * - Timers (`timers.ts`): a run started in linday starts the Everhour timer
 *   on the matching task, and stopping it stops Everhour's, which books the
 *   run itself. A timer started or switched in Everhour is followed in linday.
 * - Corrections (`corrections.ts`): linday's own changes (offline work, added
 *   or edited entries, the midnight stop) go to Everhour in whole minutes.
 * - Pull (`pull.ts`): Everhour's totals of recent days are read back; what a
 *   record holds beyond linday's share shows as one duration entry per task
 *   and day, named `everhour:<task>:<day>`.
 * - Time off (`timeOffSync.ts`): read about once an hour.
 *
 * On request, the history import (`historyImport.ts`) turns Everhour's days
 * before linday had time into entries, a month at a time.
 *
 * Which task books to which is in `links.ts`, connecting in `connection.ts`,
 * the pure rules in `plan.ts` and `pullPlan.ts`, the queries in `store.ts`.
 * `descriptor.ts` notes inside each command what the next sync has to do.
 */

/** How long a sync waits for the next one when nothing asks for it earlier. */
const POLL = "1 minute";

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
    /** The history imports, newest first, and the last day an import may fill now. */
    readonly imports: Effect.Effect<EverhourImports>;
    /** What importing the days from `from` would write, read from Everhour; writes nothing. */
    previewImport(from: string): Effect.Effect<ImportPreview, EverhourError | SecretUnavailable | EverhourImportRefused>;
    /** Starts an import of the days from `from`; `importMonth` then writes it a month at a time. */
    beginImport(from: string): Effect.Effect<ImportStarted, EverhourError | SecretUnavailable | EverhourImportRefused>;
    /** Writes the next month of a running import, whole or not at all, and returns the import as it is then. */
    importMonth(importId: string): Effect.Effect<EverhourImport, EverhourError | SecretUnavailable | EverhourImportRefused>;
    /** Stops an import after the month it is on; what it wrote stays. */
    cancelImport(importId: string): Effect.Effect<void>;
    /** Takes an import back: its entries, and what it made that has nothing else. Nothing goes to Everhour. */
    undoImport(importId: string): Effect.Effect<void, EverhourImportRefused>;
  }
>()("linday/integrations/EverhourSync") {
  static readonly layer = Layer.effect(
    EverhourSync,
    Effect.gen(function* () {
      const ctx = yield* makeContext;
      const { sql, oneAtATime, wake, started, reached, timeOffAsked, retryAllRefused, holdUntil, transactional } = ctx;
      const { invalidate, credentials, requestSync, scope } = ctx;
      const bookings = makeBookings(ctx);
      const links = makeLinks(ctx, bookings);
      const timers = makeTimers(ctx, links, bookings);
      const corrections = makeCorrections(ctx, links, bookings);
      const pulls = makePull(ctx, links);
      const timeOff = makeTimeOffSync(ctx);
      const connections = makeConnection(ctx, links, timers, timeOff);
      const views = makeViews(ctx);
      const history = makeHistoryImport(ctx, links, yield* SecureRandom.SecureRandom);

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
          const notices = yield* timers.mirrorTimers(session);
          yield* timers.followEverhourTimer(session);
          yield* corrections.sendCorrections(session);
          yield* pulls.pull(session);
          const timeOffProblem = yield* timeOff.pullTimeOff(session);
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

      const start = Effect.gen(function* () {
        if (yield* Ref.getAndSet(started, true)) return;
        const next = Queue.take(wake).pipe(Effect.timeoutOption(POLL));
        yield* Effect.forkIn(Effect.forever(Effect.andThen(sync, next)), scope);
      }).pipe(Effect.withSpan("EverhourSync.start"));

      // What talks to Everhour and then writes runs to its end, even when the
      // caller is interrupted, so what Everhour was told is written down here
      // (`connect`, `readHistory` and `importMonth` too). Not `start`'s own loop, which ends
      // with the app.
      return EverhourSync.of({
        connection: connections.connection,
        connect: connections.connect,
        disconnect: toTheEnd(connections.disconnect),
        disconnectAnyway: toTheEnd(connections.disconnectAnyway),
        sync: toTheEnd(sync),
        syncAll: toTheEnd(syncAll),
        start,
        requestSync,
        searchTasks: links.searchTasks,
        taskLink: links.taskLink,
        chooseTask: links.chooseTask,
        clearTask: links.clearTask,
        attention: views.attention,
        status: views.status,
        resolve: corrections.resolve,
        readHistory: pulls.readHistory,
        imports: history.imports,
        previewImport: history.previewImport,
        beginImport: history.beginImport,
        importMonth: history.importMonth,
        cancelImport: history.cancelImport,
        undoImport: history.undoImport,
      });
    }),
  );
}
