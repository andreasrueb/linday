import type { Task } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { TaskNotFound } from "./errors";
import { findAll, makeHydrate, run, TaskRow } from "./rows";
import { nowIso } from "./time";

export interface TaskInput {
  readonly title: string;
  readonly description?: string | undefined;
  readonly estimateMinutes?: number | undefined;
  readonly position?: number | undefined;
}

export type TaskChanges = Partial<
  Pick<Task, "title" | "description" | "estimateMinutes" | "position">
>;

export class Tasks extends Context.Service<
  Tasks,
  {
    /** All tasks, or with `backlog` only those never planned for a day. */
    list(filter?: { readonly backlog?: boolean }): Effect.Effect<ReadonlyArray<Task>>;
    get(id: string): Effect.Effect<Task, TaskNotFound>;
    create(input: TaskInput): Effect.Effect<Task>;
    update(id: string, changes: TaskChanges): Effect.Effect<void>;
    /** Deletes the task with its cycle items, time entries and label links. */
    delete(id: string): Effect.Effect<void>;
    addLabel(taskId: string, labelId: string): Effect.Effect<void>;
    removeLabel(taskId: string, labelId: string): Effect.Effect<void>;
  }
>()("linday/data/Tasks") {
  static readonly layer = Layer.effect(
    Tasks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;

      const hydrate = makeHydrate(sql);

      const allTasks = findAll({
        Request: Schema.Void,
        Result: TaskRow,
        execute: () => sql`SELECT * FROM tasks ORDER BY position`,
      });
      const backlogTasks = findAll({
        Request: Schema.Void,
        Result: TaskRow,
        execute: () => sql`
          SELECT t.* FROM tasks t
          WHERE NOT EXISTS (SELECT 1 FROM cycle_items ci WHERE ci.task_id = t.id)
          ORDER BY t.position`,
      });
      const taskById = findAll({
        Request: Schema.String,
        Result: TaskRow,
        execute: (id) => sql`SELECT * FROM tasks WHERE id = ${id}`,
      });

      const list = Effect.fn("Tasks.list")(function* (filter?: { readonly backlog?: boolean }) {
        return yield* hydrate.tasks(yield* (filter?.backlog ? backlogTasks() : allTasks()));
      });

      const get = Effect.fn("Tasks.get")(function* (id: string) {
        const [task] = yield* hydrate.tasks(yield* taskById(id));
        if (!task) return yield* new TaskNotFound({ id });
        return task;
      });

      const create = Effect.fn("Tasks.create")(function* (input: TaskInput) {
        const now = yield* nowIso;
        const row: TaskRow = {
          id: yield* random.uuidV4(),
          title: input.title,
          description: input.description ?? null,
          estimateMinutes: input.estimateMinutes ?? null,
          position: input.position ?? 0,
          createdAt: now,
          updatedAt: now,
        };
        yield* run(sql`INSERT INTO tasks ${sql.insert(row)}`);
        return { ...row, status: "backlog", labels: [] } satisfies Task;
      });

      const update = Effect.fn("Tasks.update")(function* (id: string, changes: TaskChanges) {
        if (Object.keys(changes).length === 0) return;
        const updatedAt = yield* nowIso;
        yield* run(sql`UPDATE tasks SET ${sql.update({ ...changes, updatedAt })} WHERE id = ${id}`);
      });

      return Tasks.of({
        list,
        get,
        create,
        update,
        delete: Effect.fn("Tasks.delete")(function* (id: string) {
          yield* run(sql`DELETE FROM tasks WHERE id = ${id}`);
        }),
        addLabel: Effect.fn("Tasks.addLabel")(function* (taskId: string, labelId: string) {
          yield* run(sql`INSERT OR IGNORE INTO task_labels ${sql.insert({ taskId, labelId })}`);
        }),
        removeLabel: Effect.fn("Tasks.removeLabel")(function* (taskId: string, labelId: string) {
          yield* run(sql`DELETE FROM task_labels WHERE task_id = ${taskId} AND label_id = ${labelId}`);
        }),
      });
    }),
  );
}
