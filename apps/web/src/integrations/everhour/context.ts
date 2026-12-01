import type { Origin } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { Commands } from "@/data/Commands";
import { IssueFollower } from "@/data/integrations";
import type { TableName } from "@/data/schema";
import { SealedSecret, SecretVault } from "@/data/secrets";
import { interruptIfReplaced, StorageGuard } from "@/data/StorageGuard";
import { writeTransaction } from "@/data/transaction";
import { findOne } from "@/data/rows";
import { EverhourApi, type EverhourKey } from "./EverhourApi";
import { type EverhourSettings, type EverhourTaskLink, SettingsJson } from "./model";
import { EVERHOUR } from "./plan";
import { makeStore } from "./store";

/*
 * What the parts of the Everhour sync share: the services, the queries, the
 * state of this session and how a write is made.
 */

export const origin: Origin = { _tag: "Integration", integrationId: EVERHOUR };

/** One sync's access to Everhour. */
export interface Session {
  readonly key: EverhourKey;
  readonly userId: number;
  /** Matches found in this sync, so each task is searched once. */
  readonly matches: Map<string, EverhourTaskLink | null>;
}

export const makeContext = Effect.gen(function* () {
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
  const transactional = <A, E, R>(effect: Effect.Effect<A, E, R>) => write(Effect.andThen(interruptIfReplaced(replaced), effect));
  const invalidate = Effect.fnUntraced(function* (tables: ReadonlyArray<TableName>) {
    yield* (yield* Reactivity.Reactivity).invalidate(tables);
  });

  const store = makeStore(sql);
  const loadSecret = findOne({
    Request: Schema.Void,
    Result: SealedSecret,
    execute: () => sql`SELECT scheme, secret AS value FROM integration_secrets WHERE integration_id = ${EVERHOUR}`,
  });
  const encodeSettings = (settings: EverhourSettings) => Schema.encodeEffect(SettingsJson)(settings).pipe(Effect.orDie);

  const requestSync = Queue.offer(wake, undefined).pipe(Effect.asVoid, Effect.withSpan("EverhourSync.requestSync"));

  /** The stored key and the connection's user, when connected. */
  const credentials = Effect.gen(function* () {
    const current = yield* store.loadConnection();
    const secret = yield* loadSecret();
    if (Option.isNone(current) || Option.isNone(secret)) return Option.none();
    const key = yield* vault.open(secret.value);
    return Option.some({ key, userId: current.value.settings.userId });
  });

  const recordFor = Effect.fnUntraced(function* (session: Session, everhourTaskId: string, day: string) {
    const records = yield* api.records(session.key, session.userId, day, day);
    return Option.fromNullishOr(records.find((record) => record.taskId === everhourTaskId));
  });

  return {
    sql,
    api,
    vault,
    commands,
    follower,
    zone,
    scope,
    oneAtATime,
    wake,
    started,
    reached,
    timeOffAsked,
    retryAllRefused,
    holdUntil,
    transactional,
    invalidate,
    store,
    encodeSettings,
    requestSync,
    credentials,
    recordFor,
  };
});

export type EverhourContext = Effect.Success<typeof makeContext>;
