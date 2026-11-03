import type { TimeEntry } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { TimeEntryEditRejected, TimeEntryNotFound } from "./errors";
import { findAll, findOne, run, TimeEntryRow } from "./rows";
import { secondsBetween } from "./time";

export class TimeEntries extends Context.Service<
  TimeEntries,
  {
    list(cycleItemId: string): Effect.Effect<ReadonlyArray<TimeEntry>>;
    /**
     * Add a finished entry by hand. Running entries only start when an item
     * moves to In Progress.
     */
    create(
      cycleItemId: string,
      times: { readonly startedAt: string; readonly endedAt: string },
    ): Effect.Effect<TimeEntry>;
    /**
     * Change an entry's times. A running entry stays running (`endedAt:
     * null`) and a finished one stays finished.
     */
    update(
      cycleItemId: string,
      id: string,
      times: { readonly startedAt: string; readonly endedAt: string | null },
    ): Effect.Effect<void, TimeEntryNotFound | TimeEntryEditRejected>;
    delete(cycleItemId: string, id: string): Effect.Effect<void>;
  }
>()("linday/data/TimeEntries") {
  static readonly layer = Layer.effect(
    TimeEntries,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;

      const ItemEntry = Schema.Struct({ cycleItemId: Schema.String, id: Schema.String });
      const entriesOf = findAll({
        Request: Schema.String,
        Result: TimeEntryRow,
        execute: (cycleItemId) =>
          sql`SELECT * FROM time_entries WHERE cycle_item_id = ${cycleItemId} ORDER BY started_at`,
      });
      const entryOf = findOne({
        Request: ItemEntry,
        Result: TimeEntryRow,
        execute: ({ cycleItemId, id }) =>
          sql`SELECT * FROM time_entries WHERE cycle_item_id = ${cycleItemId} AND id = ${id}`,
      });

      const create = Effect.fn("TimeEntries.create")(function* (
        cycleItemId: string,
        times: { readonly startedAt: string; readonly endedAt: string },
      ) {
        const entry: TimeEntry = {
          id: yield* random.uuidV4(),
          cycleItemId,
          ...times,
          durationSeconds: secondsBetween(times.startedAt, times.endedAt),
        };
        yield* run(sql`INSERT INTO time_entries ${sql.insert(entry)}`);
        return entry;
      });

      const update = Effect.fn("TimeEntries.update")(
        function* (
          cycleItemId: string,
          id: string,
          times: { readonly startedAt: string; readonly endedAt: string | null },
        ) {
          const found = yield* entryOf({ cycleItemId, id });
          if (Option.isNone(found)) return yield* new TimeEntryNotFound({ id });
          const entry = found.value;

          const running = entry.endedAt === null;
          if (running !== (times.endedAt === null)) {
            return yield* new TimeEntryEditRejected({ reason: running ? "running" : "finished" });
          }

          const durationSeconds =
            times.endedAt === null ? null : secondsBetween(times.startedAt, times.endedAt);
          yield* run(
            sql`UPDATE time_entries SET ${sql.update({ ...times, durationSeconds })} WHERE id = ${id}`,
          );
        },
        (effect) => sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die)),
      );

      return TimeEntries.of({
        list: Effect.fn("TimeEntries.list")(function* (cycleItemId: string) {
          return yield* entriesOf(cycleItemId);
        }),
        create,
        update,
        delete: Effect.fn("TimeEntries.delete")(function* (cycleItemId: string, id: string) {
          yield* run(sql`DELETE FROM time_entries WHERE cycle_item_id = ${cycleItemId} AND id = ${id}`);
        }),
      });
    }),
  );
}
