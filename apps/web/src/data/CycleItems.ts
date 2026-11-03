import { CycleItemStatus, type CycleItem } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { planCycleItemMove, type MoveContext } from "./cycleItemTransition";
import { CycleItemNotFound } from "./errors";
import { CycleItemRow, findAll, findOne, makeHydrate, run, TimeEntryRow } from "./rows";
import { nowIso, secondsBetween } from "./time";
import { makeWrites } from "./writes";

export interface PlanOptions {
  readonly estimateMinutes?: number | undefined;
  readonly position?: number | undefined;
}

export interface MoveInput {
  readonly status: CycleItemStatus;
  readonly cycleId?: string | undefined;
  readonly position?: number | undefined;
}

const IdRow = Schema.Struct({ id: Schema.String });
const IdStatusRow = Schema.Struct({ id: Schema.String, status: CycleItemStatus });
const EstimateRow = Schema.Struct({ estimateMinutes: Schema.NullOr(Schema.Number) });
const TaskDay = Schema.Struct({ taskId: Schema.String, cycleId: Schema.String });

export class CycleItems extends Context.Service<
  CycleItems,
  {
    /** The items planned for a day, by position, with their task and time entries. */
    list(cycleId: string): Effect.Effect<ReadonlyArray<CycleItem>>;
    /** Every day a task was planned for, oldest first. */
    listForTask(taskId: string): Effect.Effect<ReadonlyArray<CycleItem>>;
    /** Plan a task for a day; returns the existing item if it is already planned. */
    assign(taskId: string, cycleId: string, options?: PlanOptions): Effect.Effect<string>;
    /** Remove a task from a day, with that day's time entries. */
    unassign(taskId: string, cycleId: string): Effect.Effect<void>;
    /** Move an item to another day: removed from its day, planned for `cycleId`. */
    reschedule(
      id: string,
      cycleId: string,
      options?: PlanOptions,
    ): Effect.Effect<string, CycleItemNotFound>;
    /** Change an item's status (and position or day), with the rules of `planCycleItemMove`. */
    move(id: string, input: MoveInput): Effect.Effect<void, CycleItemNotFound>;
  }
>()("linday/data/CycleItems") {
  static readonly layer = Layer.effect(
    CycleItems,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const writes = makeWrites(sql, random);

      /** Runs `effect` in one transaction; database failures are defects. */
      const transactional = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const hydrate = makeHydrate(sql);

      const itemById = findOne({
        Request: Schema.String,
        Result: CycleItemRow,
        execute: (id) => sql`SELECT * FROM cycle_items WHERE id = ${id}`,
      });
      const itemOfTaskOnDay = findOne({
        Request: TaskDay,
        Result: IdRow,
        execute: ({ taskId, cycleId }) =>
          sql`SELECT id FROM cycle_items WHERE task_id = ${taskId} AND cycle_id = ${cycleId}`,
      });
      const taskEstimate = findOne({
        Request: Schema.String,
        Result: EstimateRow,
        execute: (taskId) => sql`SELECT estimate_minutes FROM tasks WHERE id = ${taskId}`,
      });
      const itemsOfDay = findAll({
        Request: Schema.String,
        Result: CycleItemRow,
        execute: (cycleId) => sql`SELECT * FROM cycle_items WHERE cycle_id = ${cycleId} ORDER BY position`,
      });
      const itemsOfTask = findAll({
        Request: Schema.String,
        Result: CycleItemRow,
        execute: (taskId) => sql`SELECT * FROM cycle_items WHERE task_id = ${taskId} ORDER BY cycle_id`,
      });
      const otherInProgress = findAll({
        Request: Schema.String,
        Result: IdRow,
        execute: (id) => sql`SELECT id FROM cycle_items WHERE status = 'in_progress' AND id != ${id}`,
      });
      const ItemRef = Schema.Struct({ id: Schema.String, taskId: Schema.String, cycleId: Schema.String });
      const pastIncompleteOf = findAll({
        Request: ItemRef,
        Result: IdStatusRow,
        execute: (item) => sql`
          SELECT id, status FROM cycle_items
          WHERE task_id = ${item.taskId} AND id != ${item.id}
            AND cycle_id < ${item.cycleId} AND status != 'done'`,
      });
      const untrackedFutureOf = findAll({
        Request: ItemRef,
        Result: IdRow,
        execute: (item) => sql`
          SELECT ci.id FROM cycle_items ci
          WHERE ci.task_id = ${item.taskId} AND ci.id != ${item.id}
            AND ci.cycle_id > ${item.cycleId} AND ci.status != 'done'
            AND NOT EXISTS (
              SELECT 1 FROM time_entries te
              WHERE te.cycle_item_id = ci.id AND te.duration_seconds > 0
            )`,
      });
      const entriesOf = findAll({
        Request: Schema.String,
        Result: TimeEntryRow,
        execute: (cycleItemId) => sql`SELECT * FROM time_entries WHERE cycle_item_id = ${cycleItemId}`,
      });

      const findItem = Effect.fnUntraced(function* (id: string) {
        const item = yield* itemById(id);
        if (Option.isNone(item)) return yield* new CycleItemNotFound({ id });
        return item.value;
      });

      const assignNow = Effect.fnUntraced(function* (
        taskId: string,
        cycleId: string,
        options?: PlanOptions,
      ) {
        const existing = yield* itemOfTaskOnDay({ taskId, cycleId });
        if (Option.isSome(existing)) return existing.value.id;

        const estimateMinutes =
          options?.estimateMinutes === undefined
            ? Option.match(yield* taskEstimate(taskId), {
                onNone: () => null,
                onSome: (task) => task.estimateMinutes,
              })
            : options.estimateMinutes;

        const now = yield* nowIso;
        const row: CycleItemRow = {
          id: yield* random.uuidV4(),
          taskId,
          cycleId,
          status: "todo",
          estimateMinutes,
          position: options?.position ?? 0,
          createdAt: now,
          updatedAt: now,
        };
        yield* run(sql`INSERT INTO cycle_items ${sql.insert(row)}`);
        yield* writes.recordTransition(row.id, null, "todo", now);
        return row.id;
      });

      /** What `planCycleItemMove` needs to know about `current`. */
      const loadMoveContext = Effect.fnUntraced(function* (current: CycleItemRow, now: string) {
        const others = yield* otherInProgress(current.id);
        const pastIncomplete = yield* pastIncompleteOf(current);
        const untrackedFuture = yield* untrackedFutureOf(current);
        const entries = yield* entriesOf(current.id);
        // A running entry counts with the duration it gets when stopped now.
        const trackedSeconds = entries
          .map((entry) =>
            entry.endedAt === null
              ? secondsBetween(entry.startedAt, now)
              : (entry.durationSeconds ?? 0),
          )
          .filter((seconds) => seconds > 0)
          .reduce((sum, seconds) => sum + seconds, 0);

        return {
          item: { id: current.id, status: current.status },
          otherInProgressIds: others.map((row) => row.id),
          pastIncomplete,
          untrackedFutureIds: untrackedFuture.map((row) => row.id),
          trackedSeconds,
        } satisfies MoveContext;
      });

      const move = Effect.fn("CycleItems.move")(function* (id: string, input: MoveInput) {
        const now = yield* nowIso;
        const current = yield* findItem(id);
        const effects = planCycleItemMove(yield* loadMoveContext(current, now), input.status);

        for (const effect of effects) {
          switch (effect.type) {
            case "stopTimer":
              yield* writes.closeOpenEntries(effect.itemId, now);
              break;
            case "startTimer":
              yield* run(sql`INSERT INTO time_entries ${sql.insert({
                id: yield* random.uuidV4(),
                cycleItemId: effect.itemId,
                startedAt: now,
                endedAt: null,
                durationSeconds: null,
              })}`);
              break;
            case "setStatus":
              yield* run(sql`UPDATE cycle_items SET ${sql.update({ status: effect.to, updatedAt: now })}
                             WHERE id = ${effect.itemId}`);
              yield* writes.recordTransition(effect.itemId, effect.from, effect.to, now);
              break;
            case "delete":
              yield* run(sql`DELETE FROM cycle_items WHERE id = ${effect.itemId}`);
              break;
            case "update": {
              const changes = {
                status: effect.to,
                updatedAt: now,
                ...(input.cycleId === undefined ? {} : { cycleId: input.cycleId }),
                ...(input.position === undefined ? {} : { position: input.position }),
              };
              yield* run(sql`UPDATE cycle_items SET ${sql.update(changes)} WHERE id = ${effect.itemId}`);
              if (effect.from !== effect.to) {
                yield* writes.recordTransition(effect.itemId, effect.from, effect.to, now);
              }
              break;
            }
          }
        }
      }, transactional);

      return CycleItems.of({
        list: Effect.fn("CycleItems.list")(function* (cycleId: string) {
          return yield* hydrate.cycleItems(yield* itemsOfDay(cycleId));
        }),
        listForTask: Effect.fn("CycleItems.listForTask")(function* (taskId: string) {
          return yield* hydrate.cycleItems(yield* itemsOfTask(taskId));
        }),
        assign: Effect.fn("CycleItems.assign")(function* (
          taskId: string,
          cycleId: string,
          options?: PlanOptions,
        ) {
          return yield* assignNow(taskId, cycleId, options);
        }, transactional),
        unassign: Effect.fn("CycleItems.unassign")(function* (taskId: string, cycleId: string) {
          yield* run(sql`DELETE FROM cycle_items WHERE task_id = ${taskId} AND cycle_id = ${cycleId}`);
        }),
        reschedule: Effect.fn("CycleItems.reschedule")(function* (
          id: string,
          cycleId: string,
          options?: PlanOptions,
        ) {
          const item = yield* findItem(id);
          yield* run(sql`DELETE FROM cycle_items WHERE id = ${id}`);
          return yield* assignNow(item.taskId, cycleId, options);
        }, transactional),
        move,
      });
    }),
  );
}
