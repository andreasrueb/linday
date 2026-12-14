import { Day, TimeOff } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { EverhourTaskLink } from "@/integrations/everhour/model";
import { HandOffChoices, LinkState, PointMinutes, RemoteSnapshot, taskIdOf } from "@/integrations/linear/plan";
import { findAll, findOne, run } from "./rows";
import { SnapshotInvalid } from "./errors";

// Only allow-listed fields cross the backup boundary. Neither credentials nor
// in-flight sync operations can be replayed by importing a file.
const Preferences = Schema.Struct({
  viewerId: Schema.String,
  unassignedTeamIds: Schema.Array(Schema.String),
  handOff: Schema.optionalKey(HandOffChoices),
  pointMinutes: Schema.optionalKey(PointMinutes),
});
const Issue = Schema.Struct({
  taskId: Schema.String,
  externalId: Schema.String,
  state: LinkState,
  remote: RemoteSnapshot,
});
const LinearBackup = Schema.Struct({ preferences: Preferences, issues: Schema.Array(Issue) });
const Account = Schema.Struct({ userId: Schema.Int, userName: Schema.String, teamName: Schema.String });
const Choice = Schema.Struct({ taskId: Schema.String, ...EverhourTaskLink.fields });
const Total = Schema.Struct({ day: Day, seconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) });
const RecordTotal = Schema.Struct({
  ...Total.fields,
  everhourTaskId: Schema.String,
  everhourTaskName: Schema.String,
});
const Share = Schema.Struct({
  taskId: Schema.String,
  day: Day,
  everhourTaskId: Schema.String,
  bookedS: Schema.Int.check(Schema.isGreaterThan(0)),
});
const Leave = Schema.Struct({ ...TimeOff.fields, source: Schema.Literal("everhour") });
export const LinkBackup = Schema.Struct({
  linear: Schema.optionalKey(LinearBackup),
  everhour: Schema.optionalKey(
    Schema.Struct({
      account: Account,
      choices: Schema.Array(Choice),
      days: Schema.Array(Total),
      records: Schema.optionalKey(Schema.Array(RecordTotal)),
      shares: Schema.optionalKey(Schema.Array(Share)),
      timeOff: Schema.Array(Leave),
    }),
  ),
});
type LinkBackup = typeof LinkBackup.Type;
const Pending = Schema.fromJsonString(LinearBackup);

export const exportLinks = Effect.fn("Admin.exportLinks")(function* (sql: SqlClient.SqlClient) {
  const pending = yield* findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ payload: Pending }),
    execute: () => sql`SELECT payload FROM pending_linear_restore`,
  })();
  const connection = yield* findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ settings: Schema.fromJsonString(Preferences) }),
    execute: () =>
      sql`SELECT settings FROM integration_connections WHERE integration_id='linear' AND json_type(settings, '$.viewerId')='text'`,
  })();
  const account = yield* findOne({
    Request: Schema.Void,
    Result: Account,
    execute: () => sql`SELECT user_id, user_name, team_name FROM everhour_account`,
  })();
  const linear = Option.isSome(connection)
    ? {
        preferences: connection.value.settings,
        // A link without a task records a deliberate deletion in Linear sync.
        issues: yield* findAll({
          Request: Schema.Void,
          Result: Schema.Struct({ ...Issue.fields, remote: Schema.fromJsonString(RemoteSnapshot) }),
          execute: () =>
            sql`SELECT task_id, external_id, remote, state FROM integration_task_links WHERE integration_id='linear' ORDER BY task_id`,
        })(),
      }
    : Option.getOrUndefined(pending)?.payload;
  const everhour = Option.isSome(account)
    ? {
        account: account.value,
        days: yield* findAll({
          Request: Schema.Void,
          Result: Total,
          execute: () => sql`SELECT day, seconds FROM everhour_days ORDER BY day`,
        })(),
        records: yield* findAll({
          Request: Schema.Void,
          Result: RecordTotal,
          execute: () => sql`SELECT * FROM everhour_records ORDER BY day, everhour_task_id`,
        })(),
        shares: yield* findAll({
          Request: Schema.Void,
          Result: Share,
          execute: () => sql`SELECT s.* FROM everhour_booking_shares s JOIN tasks t ON t.id=s.task_id
            WHERE s.booked_s>0 ORDER BY task_id, day, everhour_task_id`,
        })(),
        timeOff: yield* findAll({
          Request: Schema.Void,
          Result: Leave,
          execute: () => sql`SELECT * FROM time_off WHERE source='everhour' ORDER BY source_id`,
        })(),
        choices: yield* findAll({
          Request: Schema.Void,
          Result: Choice,
          execute: () => sql`SELECT l.* FROM everhour_task_links l JOIN tasks t ON t.id=l.task_id ORDER BY l.task_id`,
        })(),
      }
    : undefined;
  return { ...(linear && { linear }), ...(everhour && { everhour }) };
});

// Called inside the import or connect transaction. Leave credentials and the
// freshly verified account name alone. Never apply another viewer's preferences.
export const resumeLinear = Effect.fn("Admin.resumeLinear")(function* (sql: SqlClient.SqlClient) {
  const pending = yield* findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ payload: Pending }),
    execute: () => sql`SELECT p.payload FROM pending_linear_restore p JOIN integration_connections c
      ON c.integration_id='linear' AND json_extract(c.settings,'$.viewerId')=json_extract(p.payload,'$.preferences.viewerId')`,
  })();
  if (Option.isNone(pending)) return;
  const { preferences } = pending.value.payload;
  const settings = yield* Schema.encodeEffect(Schema.fromJsonString(Preferences))(preferences).pipe(Effect.orDie);
  yield* run(sql`UPDATE integration_connections SET settings=json_patch(json_remove(settings,'$.handOff','$.pointMinutes'),${settings})
    WHERE integration_id='linear'`);
  yield* run(sql`INSERT INTO integration_task_links (integration_id,task_id,external_id,remote,state)
    SELECT 'linear', value->>'taskId', value->>'externalId', value->'remote', value->>'state'
    FROM pending_linear_restore, json_each(payload, '$.issues')
    WHERE NOT EXISTS (SELECT 1 FROM integration_task_links WHERE integration_id='linear'
      AND (task_id=value->>'taskId' OR external_id=value->>'externalId'))`);
  yield* run(sql`DELETE FROM pending_linear_restore`);
});

export const restoreLinks = Effect.fn("Admin.restoreLinks")(function* (sql: SqlClient.SqlClient, links: LinkBackup | undefined) {
  yield* run(sql`DELETE FROM pending_linear_restore`);
  if (links?.linear) {
    const { issues, preferences } = links.linear;
    if (
      new Set(issues.map((i) => i.externalId)).size !== issues.length ||
      issues.some((i) => i.taskId !== taskIdOf(i.externalId))
    ) {
      return yield* new SnapshotInvalid({ issues: ["Invalid or duplicate Linear issue links."] });
    }
    const payload = yield* Schema.encodeEffect(Pending)(links.linear).pipe(Effect.orDie);
    yield* sql`INSERT INTO pending_linear_restore (id, payload) SELECT 1, ${payload}
      WHERE NOT EXISTS (SELECT 1 FROM integration_connections WHERE integration_id='linear'
        AND json_extract(settings,'$.viewerId') IS NOT ${preferences.viewerId})`;
    yield* resumeLinear(sql);
  }
  // Older exports lack choices. Keep local choices only for surviving tasks.
  yield* run(sql`DELETE FROM everhour_task_links WHERE task_id NOT IN (SELECT id FROM tasks)`);
  if (links?.everhour) {
    const { account, choices, days, timeOff } = links.everhour;
    // The existing account guard in EverhourSync.connect requires confirmation
    // and clears the old choices before a different account can send time.
    yield* sql`INSERT INTO everhour_account (id,user_id,user_name,team_name)
      VALUES (1,${account.userId},${account.userName},${account.teamName}) ON CONFLICT(id) DO NOTHING`;
    const same = yield* sql`SELECT 1 FROM everhour_account WHERE user_id=${account.userId}`;
    if (same.length === 0) return;
    // A normal sync fetches only recent dates. Fill historical gaps without
    // replacing more current totals or leave already read from this account.
    for (let i = 0; i < days.length; i += 100) {
      const [first, ...rest] = days.slice(i, i + 100);
      if (first !== undefined) yield* sql`INSERT INTO everhour_days ${sql.insert([first, ...rest])} ON CONFLICT(day) DO NOTHING`;
    }
    for (const record of links.everhour.records ?? []) {
      yield* sql`INSERT INTO everhour_records ${sql.insert(record)} ON CONFLICT(everhour_task_id,day) DO NOTHING`;
    }
    // The import hook rebuilt bookings from closed entries. Preserve the
    // original destinations only for days covered by that baseline. A live
    // timer or an unsent correction can have shares beyond those entries.
    const shares = links.everhour.shares ?? [];
    const sums = new Map<string, number>();
    for (const row of shares) {
      const key = row.day + row.taskId;
      sums.set(key, (sums.get(key) ?? 0) + row.bookedS);
    }
    for (const row of shares) {
      const total = sums.get(row.day + row.taskId)!;
      yield* sql`INSERT INTO everhour_booking_shares (task_id,day,everhour_task_id,booked_s)
        SELECT task_id,day,${row.everhourTaskId},${row.bookedS} FROM everhour_bookings
        WHERE task_id=${row.taskId} AND day=${row.day} AND booked_s>=${total}`;
    }
    for (const entry of timeOff) {
      yield* sql`INSERT INTO time_off ${sql.insert(entry)} ON CONFLICT(source,source_id) DO NOTHING`;
    }
    yield* run(sql`DELETE FROM everhour_task_links`);
    for (const choice of choices) {
      yield* sql`INSERT INTO everhour_task_links ${sql.insert(choice)}`;
    }
    const missing = yield* sql`SELECT 1 FROM everhour_task_links WHERE task_id NOT IN (SELECT id FROM tasks) LIMIT 1`;
    if (missing.length) return yield* new SnapshotInvalid({ issues: ["An Everhour choice refers to a missing task."] });
  }
});
