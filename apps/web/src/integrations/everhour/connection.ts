import { type Command, dayOf } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { run } from "@/data/rows";
import { toTheEnd } from "@/data/transaction";
import { baselineBookings } from "./baseline";
import { type EverhourContext, origin, type Session } from "./context";
import { sealForConnection } from "@/data/secrets";
import { EverhourError, type RunningTimer } from "./EverhourApi";
import type { Links } from "./links";
import { type EverhourConnection, EverhourDesktopOnly, EverhourOtherAccount, EverhourTimerNotStopped } from "./model";
import { EVERHOUR, parseEverhourStamp, PULLED_PREFIX } from "./plan";
import { ACCOUNT, type AccountRow, BOOKINGS, CONNECTIONS, compareRunDay, IMPORTS, LINKS, RECORDS, RUNS, SHARES } from "./store";
import type { Timers } from "./timers";
import { removeAllTimeOff, type TimeOffSync } from "./timeOffSync";

/*
 * Connecting and disconnecting an Everhour account. The key goes to the
 * Keychain; the state linday holds of one account is never resumed for
 * another.
 */
export const makeConnection = (ctx: EverhourContext, links: Links, timers: Timers, timeOff: TimeOffSync) => {
  const {
    sql,
    api,
    vault,
    commands,
    zone,
    oneAtATime,
    reached,
    timeOffAsked,
    holdUntil,
    transactional,
    invalidate,
    store,
    encodeSettings,
    requestSync,
    credentials,
  } = ctx;

  const connection = Effect.gen(function* () {
    return Option.map(
      yield* store.loadConnection(),
      (row): EverhourConnection => ({ ...row.settings, lastSyncAtMs: row.lastSyncAtMs, lastError: row.lastError }),
    );
  }).pipe(Effect.withSpan("EverhourSync.connection"));

  /**
   * Forgets what linday holds of another Everhour account: the time pulled
   * and imported from it (and its imports with it), the task choices, what
   * was booked and is waiting to be sent, its records and day totals, and its
   * time off. linday's own tasks and
   * time stay; nothing is sent to or taken from either account.
   */
  const startClean = Effect.fnUntraced(function* () {
    const pulled = yield* store.loadAllPulled();
    // Everhour's own entries and source: refused only when the data was replaced meanwhile.
    yield* commands
      .executeAll([...pulled.map(({ id }): Command => ({ _tag: "DeleteTimeEntry", entryId: id })), removeAllTimeOff], origin)
      .pipe(Effect.orDie);
    // The tasks made for Everhour's own tasks keep theirs: their id is the Everhour task's.
    yield* run(sql`DELETE FROM everhour_task_links WHERE task_id NOT LIKE ${`${PULLED_PREFIX}%`}`);
    yield* run(sql`DELETE FROM everhour_bookings`);
    yield* run(sql`DELETE FROM everhour_booking_shares`);
    yield* run(sql`DELETE FROM everhour_timer_runs`);
    yield* run(sql`DELETE FROM everhour_records`);
    yield* run(sql`DELETE FROM everhour_days`);
    yield* run(sql`DELETE FROM everhour_account`);
    yield* run(sql`DELETE FROM everhour_import_made`);
    yield* run(sql`DELETE FROM everhour_imports`);
    yield* invalidate([...LINKS, ...BOOKINGS, ...SHARES, ...RUNS, ...RECORDS, ...ACCOUNT, ...IMPORTS]);
  });

  const otherAccount = Effect.fnUntraced(function* (
    before: typeof AccountRow.Type,
    now: { readonly name: string; readonly teamName: string },
  ) {
    const held = Option.getOrElse(yield* store.loadHeld(), () => ({ tasks: 0, days: 0, unsent: 0, totals: 0 }));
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
  const connect = Effect.fn("EverhourSync.connect")(
    function* (apiKey: string, options?: { readonly startClean?: boolean }) {
      const key = Redacted.make(apiKey.trim());
      const sealed = yield* sealForConnection(vault, key);
      if (sealed.scheme !== "keychain") {
        return yield* new EverhourDesktopOnly({ message: "Everhour can be connected in the desktop app only." });
      }
      const user = yield* Effect.timeoutOrElse(api.me(key), {
        duration: "15 seconds",
        orElse: () =>
          Effect.fail(
            new EverhourError({
              reason: "unavailable",
              message: "Everhour took too long to verify the key. Check your connection and try again.",
            }),
          ),
      });
      // The state linday holds belongs to another account: it is not resumed.
      // Data from before linday remembered the account counts as this one's.
      const before = yield* store.loadAccount();
      const switching = Option.isSome(before) && before.value.userId !== user.id;
      if (switching && options?.startClean !== true) {
        const refusal = yield* otherAccount(before.value, user);
        return yield* refusal;
      }
      const settings = yield* encodeSettings({ userId: user.id, userName: user.name, teamName: user.teamName });
      // A timer running in linday: when Everhour's timer already runs on its
      // task, it is taken over (it books its run itself); otherwise Everhour's
      // timer starts now, and the time before goes as a correction.
      const runningBefore = yield* store.loadRunning();
      const timer = Option.isSome(runningBefore)
        ? yield* Effect.timeoutOrElse(api.currentTimer(key), {
            duration: "15 seconds",
            orElse: () =>
              Effect.fail(
                new EverhourError({
                  reason: "unavailable",
                  message: "Everhour took too long to check the running timer. Try again.",
                }),
              ),
          })
        : Option.none<RunningTimer>();
      const adopted = Option.isSome(timer) ? timer.value : null;
      const adoptedAtMs = adopted === null ? null : parseEverhourStamp(adopted.startedAt);
      const adopt =
        !switching &&
        adopted !== null &&
        adoptedAtMs !== null &&
        Option.isSome(runningBefore) &&
        (yield* links.lindayTaskFor(adopted.taskId, adopted.taskName)) === runningBefore.value.id;
      yield* Effect.gen(function* () {
        if (switching) yield* startClean();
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
        const running = yield* store.loadRunning();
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
    },
    (effect) => oneAtATime.withPermits(1)(effect),
    toTheEnd,
  );

  /**
   * Stops Everhour's timer when linday runs it, then forgets the key. When
   * it cannot be stopped, nothing is forgotten and it fails, unless
   * `anyway`: then Everhour's timer runs on, and linday forgets its run.
   * Everhour's time off from today on goes; past time off stays.
   */
  const disconnectWith = (anyway: boolean) =>
    oneAtATime.withPermits(1)(
      Effect.gen(function* () {
        const runs = (yield* store.loadRuns()).filter((runRow) => runRow.phase === "running" || runRow.phase === "stopping");
        if (runs.length > 0) {
          const stopped = yield* Effect.gen(function* () {
            const creds = yield* credentials;
            if (Option.isNone(creds)) return;
            const session: Session = { ...creds.value, matches: new Map() };
            for (const runRow of runs) yield* timers.stopRun(session, runRow);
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
        // Without the connection nothing keeps Everhour's time off current:
        // it goes from today on, and the days before stay as Everhour had them.
        yield* timeOff.keepPastTimeOff().pipe(Effect.ignore);
        yield* Ref.set(timeOffAsked, null);
        yield* Ref.set(holdUntil, 0);
      }),
    );

  const disconnect = disconnectWith(false).pipe(Effect.withSpan("EverhourSync.disconnect"));
  // Never refused: a timer that cannot be stopped is left running.
  const disconnectAnyway = disconnectWith(true).pipe(Effect.orDie, Effect.withSpan("EverhourSync.disconnectAnyway"));

  return { connection, connect, disconnect, disconnectAnyway };
};
