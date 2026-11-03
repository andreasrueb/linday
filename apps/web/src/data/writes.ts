import type { CycleItemStatus } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as SqlClient from "effect/sql/SqlClient";
import { findAll, run, TimeEntryRow } from "./rows";
import { secondsBetween } from "./time";

/** Writes shared by several services; each takes the client and id source. */
export const makeWrites = (sql: SqlClient.SqlClient, random: SecureRandom.SecureRandom["Service"]) => {
  const newId = random.uuidV4();

  const recordTransition = (
    cycleItemId: string,
    fromStatus: CycleItemStatus | null,
    toStatus: CycleItemStatus,
    transitionedAt: string,
  ) =>
    Effect.flatMap(newId, (id) =>
      run(sql`INSERT INTO status_transitions ${sql.insert({
        id,
        cycleItemId,
        fromStatus,
        toStatus,
        transitionedAt,
      })}`),
    );

  /** End a running entry, keeping `duration_seconds` in step with the times. */
  const closeEntry = (
    entry: { id: string; startedAt: string },
    endedAt: string,
    durationSeconds = secondsBetween(entry.startedAt, endedAt),
  ) => run(sql`UPDATE time_entries SET ${sql.update({ endedAt, durationSeconds })} WHERE id = ${entry.id}`);

  const openEntriesOf = findAll({
    Request: Schema.String,
    Result: TimeEntryRow,
    execute: (cycleItemId) =>
      sql`SELECT * FROM time_entries WHERE cycle_item_id = ${cycleItemId} AND ended_at IS NULL`,
  });

  /** End every running entry of a cycle item. */
  const closeOpenEntries = Effect.fn("closeOpenEntries")(function* (cycleItemId: string, endedAt: string) {
    for (const entry of yield* openEntriesOf(cycleItemId)) yield* closeEntry(entry, endedAt);
  });

  return { newId, recordTransition, closeEntry, closeOpenEntries };
};
