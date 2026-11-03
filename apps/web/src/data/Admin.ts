import { CycleItemStatus, Label, TimeEntry } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { SnapshotInvalid } from "./errors";
import { CycleItemRow, findAll, run, TaskRow } from "./rows";
import { TABLES, type TableName } from "./schema";
import { nowIso } from "./time";

const TaskLabelRow = Schema.Struct({ taskId: Schema.String, labelId: Schema.String });
const StatusTransitionRow = Schema.Struct({
  id: Schema.String,
  cycleItemId: Schema.String,
  fromStatus: Schema.NullOr(CycleItemStatus),
  toStatus: CycleItemStatus,
  transitionedAt: Schema.String,
});

/** A full backup of the database, as exported to and imported from JSON. */
export const Snapshot = Schema.Struct({
  version: Schema.Literal(2),
  exportedAt: Schema.String,
  tasks: Schema.Array(TaskRow),
  labels: Schema.Array(Label),
  taskLabels: Schema.Array(TaskLabelRow),
  cycleItems: Schema.Array(CycleItemRow),
  timeEntries: Schema.Array(TimeEntry),
  statusTransitions: Schema.Array(StatusTransitionRow),
});
export type Snapshot = typeof Snapshot.Type;

/** A snapshot as the JSON text of a backup file. */
const SnapshotJson = Schema.fromJsonString(Snapshot);
const encodeSnapshotJson = Schema.encodeEffect(Schema.fromJsonString(Snapshot, { space: 2 }));
const decodeSnapshotJson = Schema.decodeUnknownEffect(SnapshotJson);

/** Snapshot keys in insert order: every row's parents come before it. */
const SNAPSHOT_TABLES = [
  ["labels", "labels"],
  ["tasks", "tasks"],
  ["taskLabels", "task_labels"],
  ["cycleItems", "cycle_items"],
  ["timeEntries", "time_entries"],
  ["statusTransitions", "status_transitions"],
] as const satisfies ReadonlyArray<readonly [keyof Snapshot, TableName]>;

export type TableCounts = Partial<Record<TableName, number>>;

export interface ImportResult {
  readonly dryRun: boolean;
  readonly deletedCounts: TableCounts;
  readonly insertedCounts: TableCounts;
}

export type CleanupType = "duplicate_labels" | "empty_tasks" | "invalid_time_entries";

export interface CleanupFinding {
  readonly type: CleanupType;
  readonly description: string;
  readonly count: number;
  /** Rows to delete. */
  readonly ids: ReadonlyArray<string>;
}

export interface CleanupResult {
  readonly dryRun: boolean;
  readonly applied: ReadonlyArray<CleanupType>;
  readonly deletedCounts: TableCounts;
}

const CLEANUP_TABLE: Record<CleanupType, TableName> = {
  duplicate_labels: "labels",
  empty_tasks: "tasks",
  invalid_time_entries: "time_entries",
};

const CountRow = Schema.Struct({ count: Schema.Number });
const IdRow = Schema.Struct({ id: Schema.String });
const DuplicateLabelRow = Schema.Struct({ normalized: Schema.String, ids: Schema.String });
const AnyRow = Schema.Record(Schema.String, Schema.Unknown);

/** Insert in batches, below SQLite's limit on bound parameters. */
const BATCH = 100;

export class Admin extends Context.Service<
  Admin,
  {
    readonly exportSnapshot: Effect.Effect<Snapshot>;
    /** The snapshot as the JSON text of a backup file. */
    readonly exportJson: Effect.Effect<{ readonly exportedAt: string; readonly json: string }>;
    /** Parse a JSON backup; every problem is listed in the error. */
    parseSnapshot(json: string): Effect.Effect<Snapshot, SnapshotInvalid>;
    /** Replace all data with the snapshot, or with `dryRun` only count what would change. */
    importSnapshot(snapshot: Snapshot, options: { readonly dryRun: boolean }): Effect.Effect<ImportResult>;
    readonly analyzeCleanup: Effect.Effect<ReadonlyArray<CleanupFinding>>;
    applyCleanup(
      types: ReadonlyArray<CleanupType>,
      options: { readonly dryRun: boolean },
    ): Effect.Effect<CleanupResult>;
    readonly resetAllData: Effect.Effect<void>;
    listTable(table: TableName): Effect.Effect<ReadonlyArray<Record<string, unknown>>>;
    /** Delete rows by id; `task_labels` has no id column and is not supported. */
    deleteRows(table: Exclude<TableName, "task_labels">, ids: ReadonlyArray<string>): Effect.Effect<void>;
  }
>()("linday/data/Admin") {
  static readonly layer = Layer.effect(
    Admin,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reactivity = yield* Reactivity.Reactivity;

      const transactional = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      // Deleting a whole table skips SQLite's change notifications, so the
      // queries reading it are refreshed explicitly.
      const invalidateAll = reactivity.invalidate(TABLES);

      const Table = Schema.Literals(TABLES);
      const countRows = findAll({
        Request: Table,
        Result: CountRow,
        execute: (table) => sql`SELECT COUNT(*) AS count FROM ${sql(table)}`,
      });
      const count = (table: TableName) =>
        countRows(table).pipe(Effect.map(([row]) => row?.count ?? 0));
      const allRows = findAll({
        Request: Table,
        Result: AnyRow,
        execute: (table) => sql`SELECT * FROM ${sql(table)}`,
      });
      const ordered = <S extends Schema.Constraint & { readonly DecodingServices: never }>(
        Result: S,
        query: () => Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError>,
      ) => findAll({ Request: Schema.Void, Result, execute: query });
      const exportQueries = {
        tasks: ordered(TaskRow, () => sql`SELECT * FROM tasks ORDER BY created_at, id`),
        labels: ordered(Label, () => sql`SELECT * FROM labels ORDER BY name, id`),
        taskLabels: ordered(TaskLabelRow, () => sql`SELECT * FROM task_labels ORDER BY task_id, label_id`),
        cycleItems: ordered(CycleItemRow, () => sql`SELECT * FROM cycle_items ORDER BY created_at, id`),
        timeEntries: ordered(TimeEntry, () => sql`SELECT * FROM time_entries ORDER BY started_at, id`),
        statusTransitions: ordered(
          StatusTransitionRow,
          () => sql`SELECT * FROM status_transitions ORDER BY transitioned_at, id`,
        ),
      };
      const duplicateLabels = ordered(
        DuplicateLabelRow,
        () => sql`
          SELECT LOWER(TRIM(name)) AS normalized, GROUP_CONCAT(id) AS ids
          FROM labels GROUP BY LOWER(TRIM(name)) HAVING COUNT(*) > 1`,
      );
      const emptyTasks = ordered(IdRow, () => sql`SELECT id FROM tasks WHERE TRIM(title) = ''`);
      const invalidEntries = ordered(
        IdRow,
        () => sql`SELECT id FROM time_entries WHERE duration_seconds IS NOT NULL AND duration_seconds <= 0`,
      );

      const deleteAll = Effect.forEach(
        // Children first, so no row outlives its parent mid-way.
        [...SNAPSHOT_TABLES].reverse(),
        ([, table]) => run(sql`DELETE FROM ${sql(table)}`),
        { discard: true },
      );

      const exportSnapshot = Effect.gen(function* () {
        return {
          version: 2,
          exportedAt: yield* nowIso,
          tasks: yield* exportQueries.tasks(),
          labels: yield* exportQueries.labels(),
          taskLabels: yield* exportQueries.taskLabels(),
          cycleItems: yield* exportQueries.cycleItems(),
          timeEntries: yield* exportQueries.timeEntries(),
          statusTransitions: yield* exportQueries.statusTransitions(),
        } satisfies Snapshot;
      }).pipe(Effect.withSpan("Admin.exportSnapshot"));

      const exportJson = Effect.gen(function* () {
        const snapshot = yield* exportSnapshot;
        const json = yield* encodeSnapshotJson(snapshot).pipe(Effect.orDie);
        return { exportedAt: snapshot.exportedAt, json };
      }).pipe(Effect.withSpan("Admin.exportJson"));

      const parseSnapshot = Effect.fn("Admin.parseSnapshot")(function* (json: string) {
        return yield* decodeSnapshotJson(json, { errors: "all" }).pipe(
          Effect.mapError((error) => new SnapshotInvalid({ issues: error.message.split("\n") })),
        );
      });

      const importSnapshot = Effect.fn("Admin.importSnapshot")(function* (
        snapshot: Snapshot,
        options: { readonly dryRun: boolean },
      ) {
        const deletedCounts: TableCounts = {};
        const insertedCounts: TableCounts = {};
        for (const [key, table] of SNAPSHOT_TABLES) {
          deletedCounts[table] = yield* count(table);
          insertedCounts[table] = snapshot[key].length;
        }
        if (options.dryRun) return { dryRun: true, deletedCounts, insertedCounts };

        yield* transactional(
          Effect.gen(function* () {
            yield* deleteAll;
            for (const [key, table] of SNAPSHOT_TABLES) {
              const rows: ReadonlyArray<Record<string, unknown>> = snapshot[key];
              for (let i = 0; i < rows.length; i += BATCH) {
                const [first, ...rest] = rows.slice(i, i + BATCH);
                yield* run(sql`INSERT INTO ${sql(table)} ${sql.insert([first!, ...rest])}`);
              }
            }
          }),
        );
        yield* invalidateAll;
        return { dryRun: false, deletedCounts, insertedCounts };
      });

      const analyzeCleanup = Effect.gen(function* () {
        const findings: CleanupFinding[] = [];

        for (const row of yield* duplicateLabels()) {
          const ids = row.ids.split(",");
          // The first label is kept.
          findings.push({
            type: "duplicate_labels",
            description: `Label "${row.normalized}" exists ${ids.length} times`,
            count: ids.length - 1,
            ids: ids.slice(1),
          });
        }

        const empty = yield* emptyTasks();
        if (empty.length > 0) {
          findings.push({
            type: "empty_tasks",
            description: `${empty.length} task(s) with an empty title`,
            count: empty.length,
            ids: empty.map((row) => row.id),
          });
        }

        const invalid = yield* invalidEntries();
        if (invalid.length > 0) {
          findings.push({
            type: "invalid_time_entries",
            description: `${invalid.length} time entry(ies) with zero or negative duration`,
            count: invalid.length,
            ids: invalid.map((row) => row.id),
          });
        }
        return findings;
      }).pipe(Effect.withSpan("Admin.analyzeCleanup"));

      const applyCleanup = Effect.fn("Admin.applyCleanup")(function* (
        types: ReadonlyArray<CleanupType>,
        options: { readonly dryRun: boolean },
      ) {
        const findings = (yield* analyzeCleanup).filter((finding) => types.includes(finding.type));
        const deletedCounts: TableCounts = {};
        for (const finding of findings) {
          const table = CLEANUP_TABLE[finding.type];
          deletedCounts[table] = (deletedCounts[table] ?? 0) + finding.ids.length;
        }
        if (!options.dryRun) {
          yield* transactional(
            Effect.forEach(
              findings,
              (finding) =>
                run(sql`DELETE FROM ${sql(CLEANUP_TABLE[finding.type])} WHERE id IN ${sql.in(finding.ids)}`),
              { discard: true },
            ),
          );
        }
        return {
          dryRun: options.dryRun,
          applied: findings.map((finding) => finding.type),
          deletedCounts,
        };
      });

      return Admin.of({
        exportSnapshot,
        exportJson,
        parseSnapshot,
        importSnapshot,
        analyzeCleanup,
        applyCleanup,
        resetAllData: transactional(deleteAll).pipe(
          Effect.andThen(invalidateAll),
          Effect.withSpan("Admin.resetAllData"),
        ),
        listTable: Effect.fn("Admin.listTable")(function* (table: TableName) {
          return yield* allRows(table);
        }),
        deleteRows: Effect.fn("Admin.deleteRows")(function* (
          table: Exclude<TableName, "task_labels">,
          ids: ReadonlyArray<string>,
        ) {
          if (ids.length === 0) return;
          yield* transactional(run(sql`DELETE FROM ${sql(table)} WHERE id IN ${sql.in(ids)}`));
        }),
      });
    }),
  );
}
