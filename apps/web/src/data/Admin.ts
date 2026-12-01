import {
  BalanceCorrection,
  BalanceStart,
  Day,
  Label,
  OWN_TIME_OFF,
  Task,
  TaskDay,
  TaskTransition,
  TimeEntry,
  TimeOff,
  WorkSchedule,
} from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { SnapshotInvalid } from "./errors";
import { findBackupViolations } from "./invariants";
import { findAll, run } from "./rows";
import { baselineBookings } from "@/integrations/everhour/baseline";
import { TABLES, type TableName } from "./schema";
import { StorageGuard } from "./StorageGuard";
import { writeTransaction } from "./transaction";

const TaskLabelRow = Schema.Struct({ taskId: Schema.String, labelId: Schema.String });
/** The one row of `balance_start`, with its fixed id. */
const BalanceStartRow = Schema.Struct({ id: Schema.Literal(1), ...BalanceStart.fields });
const CheckedDayRow = Schema.Struct({ day: Day });
/** Time off the user entered; an integration's is not backed up. */
const OwnTimeOffRow = Schema.Struct({ ...TimeOff.fields, source: Schema.Literal(OWN_TIME_OFF) });
/** A key a backup from before it lacks; it imports as empty. */
const since = <S extends Schema.Top>(schema: S) =>
  Schema.Array(schema).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])));

/**
 * A full backup of the database, as exported to and imported from JSON. A
 * backup from before work schedules has none; it imports with none, so the
 * default schedule applies. One from before the balance imports without a
 * start, so no balance is counted. One from before time off was entered in
 * linday imports without the user's time off.
 */
export const Snapshot = Schema.Struct({
  version: Schema.Literal(1),
  exportedAtMs: Schema.Int,
  labels: Schema.Array(Label),
  tasks: Schema.Array(Task),
  taskLabels: Schema.Array(TaskLabelRow),
  taskDays: Schema.Array(TaskDay),
  timeEntries: Schema.Array(TimeEntry),
  taskTransitions: Schema.Array(TaskTransition),
  workSchedules: since(WorkSchedule),
  balanceStart: since(BalanceStartRow),
  balanceCorrections: since(BalanceCorrection),
  balanceCheckedDays: since(CheckedDayRow),
  timeOff: since(OwnTimeOffRow),
});
export type Snapshot = typeof Snapshot.Type;

const encodeSnapshotJson = Schema.encodeEffect(Schema.fromJsonString(Snapshot, { space: 2 }));
const decodeSnapshotJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Snapshot));

/** Snapshot keys with their tables, parents before children. */
const SNAPSHOT_TABLES = [
  ["labels", "labels"],
  ["tasks", "tasks"],
  ["taskLabels", "task_labels"],
  ["taskDays", "task_days"],
  ["timeEntries", "time_entries"],
  ["taskTransitions", "task_transitions"],
  ["workSchedules", "work_schedules"],
  ["balanceStart", "balance_start"],
  ["balanceCorrections", "balance_corrections"],
  ["balanceCheckedDays", "balance_checked_days"],
] as const satisfies ReadonlyArray<readonly [Exclude<keyof Snapshot, "version" | "exportedAtMs">, TableName]>;

/**
 * Integration tables, children first. They are not part of a backup (the
 * secrets must never be). A reset empties them; an import drops the links,
 * which point at the replaced tasks, and the next sync links tasks again.
 * Everhour's bookings are counted again from the imported time, as at
 * connect: what was tracked before is taken to be in Everhour already.
 * An integration's time off belongs to it, and it sends it again: a reset
 * empties it, and an import leaves it, as it does not point at tasks; only the
 * user's own time off (`OWN_TIME_OFF`) is in the backup. So do Everhour's day
 * totals.
 */
const INTEGRATION_TABLES = [
  "time_off",
  "integration_task_links",
  "everhour_task_links",
  "everhour_bookings",
  "everhour_booking_shares",
  "everhour_timer_runs",
  "everhour_records",
  "everhour_days",
  "everhour_account",
  "integration_secrets",
  "integration_connections",
] as const;

export type TableCounts = Partial<Record<TableName, number>>;

/** What an import did, or would do (`dryRun`): rows deleted and inserted per table. */
export const ImportResult = Schema.Struct({
  dryRun: Schema.Boolean,
  deletedCounts: Schema.Record(Schema.String, Schema.Int),
  insertedCounts: Schema.Record(Schema.String, Schema.Int),
});
export type ImportResult = typeof ImportResult.Type;

const CountRow = Schema.Struct({ count: Schema.Int });
const AnyRow = Schema.Record(Schema.String, Schema.Unknown);

/** Insert in batches, below SQLite's limit on bound parameters. */
const BATCH = 100;

/** Rolls a dry run back after it ran every check. */
class DryRun extends Data.TaggedError("DryRun")<{ readonly result: ImportResult }> {}

export class Admin extends Context.Service<
  Admin,
  {
    readonly exportSnapshot: Effect.Effect<Snapshot>;
    /** The snapshot as the JSON text of a backup file. */
    readonly exportJson: Effect.Effect<{ readonly exportedAtMs: number; readonly json: string }>;
    /** Parse a JSON backup; every problem is listed in the error. */
    parseSnapshot(json: string): Effect.Effect<Snapshot, SnapshotInvalid>;
    /**
     * Replace all data with the snapshot, checked against every rule across
     * rows; with `dryRun` only report what would change. A real import stops
     * all commands until the app reloads.
     */
    importSnapshot(snapshot: Snapshot, options: { readonly dryRun: boolean }): Effect.Effect<ImportResult, SnapshotInvalid>;
    /** Delete everything; stops all commands until the app reloads. */
    readonly resetAllData: Effect.Effect<void>;
    listTable(table: TableName): Effect.Effect<ReadonlyArray<Record<string, unknown>>>;
  }
>()("linday/data/Admin") {
  static readonly layer = Layer.effect(
    Admin,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reactivity = yield* Reactivity.Reactivity;
      const { replaced } = yield* StorageGuard;
      const zone = yield* DateTime.CurrentTimeZone;

      /** One transaction; inside it, invalidations wait for the commit. */
      const transactional = writeTransaction(sql, reactivity);

      // Fetched inside the transaction, so the invalidation waits for the commit.
      const invalidateAll = Effect.gen(function* () {
        yield* (yield* Reactivity.Reactivity).invalidate(TABLES);
      });

      const tableRows = {
        labels: findAll({ Request: Schema.Void, Result: Label, execute: () => sql`SELECT * FROM labels ORDER BY id` }),
        tasks: findAll({ Request: Schema.Void, Result: Task, execute: () => sql`SELECT * FROM tasks ORDER BY id` }),
        taskLabels: findAll({
          Request: Schema.Void,
          Result: TaskLabelRow,
          execute: () => sql`SELECT * FROM task_labels ORDER BY task_id, label_id`,
        }),
        taskDays: findAll({
          Request: Schema.Void,
          Result: TaskDay,
          execute: () => sql`SELECT * FROM task_days ORDER BY task_id, day`,
        }),
        timeEntries: findAll({
          Request: Schema.Void,
          Result: TimeEntry,
          execute: () => sql`SELECT * FROM time_entries ORDER BY id`,
        }),
        taskTransitions: findAll({
          Request: Schema.Void,
          Result: TaskTransition,
          execute: () => sql`SELECT * FROM task_transitions ORDER BY seq`,
        }),
        workSchedules: findAll({
          Request: Schema.Void,
          Result: WorkSchedule,
          execute: () => sql`SELECT * FROM work_schedules ORDER BY effective_from`,
        }),
        balanceStart: findAll({
          Request: Schema.Void,
          Result: BalanceStartRow,
          execute: () => sql`SELECT * FROM balance_start`,
        }),
        balanceCorrections: findAll({
          Request: Schema.Void,
          Result: BalanceCorrection,
          execute: () => sql`SELECT * FROM balance_corrections ORDER BY day, id`,
        }),
        balanceCheckedDays: findAll({
          Request: Schema.Void,
          Result: CheckedDayRow,
          execute: () => sql`SELECT * FROM balance_checked_days ORDER BY day`,
        }),
        timeOff: findAll({
          Request: Schema.Void,
          Result: OwnTimeOffRow,
          execute: () => sql`SELECT * FROM time_off WHERE source = ${OWN_TIME_OFF} ORDER BY start_day, source_id`,
        }),
      };

      const count = (table: TableName) =>
        findAll({ Request: Schema.Void, Result: CountRow, execute: () => sql`SELECT COUNT(*) AS count FROM ${sql(table)}` })().pipe(
          Effect.map(([row]) => row?.count ?? 0),
        );

      const ownTimeOffCount = findAll({
        Request: Schema.Void,
        Result: CountRow,
        execute: () => sql`SELECT COUNT(*) AS count FROM time_off WHERE source = ${OWN_TIME_OFF}`,
      })().pipe(Effect.map(([row]) => row?.count ?? 0));

      // Children first, so no row is left pointing at a deleted parent.
      const deleteAll = Effect.forEach(
        [...SNAPSHOT_TABLES].reverse(),
        ([, table]) => run(sql`DELETE FROM ${sql(table)}`),
        { discard: true },
      );

      const exportSnapshot = Effect.gen(function* () {
        return {
          version: 1 as const,
          exportedAtMs: yield* Clock.currentTimeMillis,
          labels: yield* tableRows.labels(),
          tasks: yield* tableRows.tasks(),
          taskLabels: yield* tableRows.taskLabels(),
          taskDays: yield* tableRows.taskDays(),
          timeEntries: yield* tableRows.timeEntries(),
          taskTransitions: yield* tableRows.taskTransitions(),
          workSchedules: yield* tableRows.workSchedules(),
          balanceStart: yield* tableRows.balanceStart(),
          balanceCorrections: yield* tableRows.balanceCorrections(),
          balanceCheckedDays: yield* tableRows.balanceCheckedDays(),
          timeOff: yield* tableRows.timeOff(),
        };
      }).pipe(transactional, Effect.withSpan("Admin.exportSnapshot"));

      const exportJson = Effect.gen(function* () {
        const snapshot = yield* exportSnapshot;
        const json = yield* encodeSnapshotJson(snapshot).pipe(Effect.orDie);
        return { exportedAtMs: snapshot.exportedAtMs, json };
      }).pipe(Effect.withSpan("Admin.exportJson"));

      const parseSnapshot = Effect.fn("Admin.parseSnapshot")(function* (json: string) {
        return yield* decodeSnapshotJson(json).pipe(
          Effect.mapError((error) => new SnapshotInvalid({ issues: error.message.split("\n") })),
        );
      });

      const importSnapshot = Effect.fn("Admin.importSnapshot")(function* (
        snapshot: Snapshot,
        options: { readonly dryRun: boolean },
      ) {
        const replace = Effect.gen(function* () {
          const deletedCounts: TableCounts = {};
          for (const [, table] of SNAPSHOT_TABLES) deletedCounts[table] = yield* count(table);
          yield* deleteAll;
          yield* run(sql`DELETE FROM integration_task_links`);
          yield* run(sql`DELETE FROM everhour_bookings`);
          yield* run(sql`DELETE FROM everhour_booking_shares`);
          yield* run(sql`DELETE FROM everhour_timer_runs`);
          const insertedCounts: TableCounts = {};
          for (const [key, table] of SNAPSHOT_TABLES) {
            const rows: ReadonlyArray<Record<string, unknown>> = snapshot[key];
            for (let i = 0; i < rows.length; i += BATCH) {
              const [first, ...rest] = rows.slice(i, i + BATCH);
              if (first !== undefined) yield* sql`INSERT INTO ${sql(table)} ${sql.insert([first, ...rest])}`;
            }
            insertedCounts[table] = rows.length;
          }
          // The user's time off shares its table with the integrations', which stays.
          deletedCounts.time_off = yield* ownTimeOffCount;
          yield* run(sql`DELETE FROM time_off WHERE source = ${OWN_TIME_OFF}`);
          for (let i = 0; i < snapshot.timeOff.length; i += BATCH) {
            const [first, ...rest] = snapshot.timeOff.slice(i, i + BATCH);
            if (first !== undefined) yield* sql`INSERT INTO time_off ${sql.insert([first, ...rest])}`;
          }
          insertedCounts.time_off = snapshot.timeOff.length;
          const violations = yield* findBackupViolations.pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(DateTime.CurrentTimeZone, zone),
          );
          if (violations.length > 0) return yield* new SnapshotInvalid({ issues: violations });
          yield* baselineBookings.pipe(Effect.provideService(SqlClient.SqlClient, sql));
          const result: ImportResult = { dryRun: options.dryRun, deletedCounts, insertedCounts };
          if (options.dryRun) return yield* new DryRun({ result });
          yield* Ref.set(replaced, true);
          yield* invalidateAll;
          return result;
        });
        return yield* replace.pipe(
          // A row the schema refuses is an invalid snapshot too.
          Effect.catchTag("SqlError", (error) => Effect.fail(new SnapshotInvalid({ issues: [error.message] }))),
          transactional,
          Effect.catchTag("DryRun", (dryRun) => Effect.succeed(dryRun.result)),
        );
      });

      const resetAllData = Effect.gen(function* () {
        yield* deleteAll;
        for (const table of INTEGRATION_TABLES) yield* run(sql`DELETE FROM ${sql(table)}`);
        yield* Ref.set(replaced, true);
        yield* invalidateAll;
      }).pipe(transactional, Effect.withSpan("Admin.resetAllData"));

      const listTable = Effect.fn("Admin.listTable")(function* (table: TableName) {
        return yield* findAll({ Request: Schema.Void, Result: AnyRow, execute: () => sql`SELECT * FROM ${sql(table)}` })();
      });

      return Admin.of({ exportSnapshot, exportJson, parseSnapshot, importSnapshot, resetAllData, listTable });
    }),
  );
}
