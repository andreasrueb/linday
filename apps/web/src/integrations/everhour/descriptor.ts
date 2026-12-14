import type { DomainEvent, Origin } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { IntegrationDescriptor } from "@/data/integrations";
import { run } from "@/data/rows";
import { baselineBookings } from "./baseline";
import { changedDays, EVERHOUR } from "./plan";
import { compareRunDay } from "./store";

const isEverhourOrigin = (o: Origin) => o._tag === "Integration" && o.integrationId === EVERHOUR;

/**
 * Notes what a command changed, inside its transaction: the task days to
 * compare, and the timer runs to mirror. A pause that the sync made itself
 * (the Everhour timer was stopped elsewhere) needs no mirroring, but the
 * midnight stop does, whichever command it came with. A moved start
 * moves the run's start too, which is how the run is told apart from others.
 */
const recordChanges = Effect.fn("Everhour.recordChanges")(function* (events: ReadonlyArray<DomainEvent>, commandOrigin: Origin) {
  const sql = yield* SqlClient.SqlClient;
  const connected = yield* sql`SELECT 1 AS one FROM integration_connections WHERE integration_id = ${EVERHOUR}`.pipe(
    Effect.orDie,
  );
  // Once an account was connected, the days keep being noted while it is
  // disconnected, so that connecting it again sends what changed meanwhile.
  const known = yield* sql`SELECT 1 AS one FROM everhour_account`.pipe(Effect.orDie);
  if (connected.length === 0 && known.length === 0) return;
  for (const { taskId, day } of changedDays(events)) {
    yield* run(sql`
        INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
        VALUES (${taskId}, ${day}, 0, 'dirty', 1)
        ON CONFLICT (task_id, day) DO UPDATE SET state = 'dirty', note = NULL, version = version + 1`);
  }
  if (connected.length === 0) return;
  const addedTasks = new Set(events.filter((e) => e._tag === "TimeEntryAdded").map((e) => e.taskId));
  for (const event of events) {
    if (event._tag !== "TimerStartCorrected") continue;
    // Splitting a running segment around a break closes the earlier part as an entry and moves the
    // running start forward: rotate the Everhour run so its live timer doesn't overlap the closed entry.
    if (event.to > event.from && addedTasks.has(event.taskId)) {
      yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'cancelled'
          WHERE task_id = ${event.taskId} AND started_at_ms = ${event.from} AND phase = 'wanted'`);
      yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'stopping'
          WHERE task_id = ${event.taskId} AND started_at_ms = ${event.from} AND phase = 'running'`);
      yield* run(sql`
          INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase)
          VALUES (${event.taskId}, ${event.to}, 'wanted')`);
    } else {
      yield* run(sql`
          UPDATE everhour_timer_runs SET started_at_ms = ${event.to}
          WHERE task_id = ${event.taskId} AND started_at_ms = ${event.from} AND phase IN ('wanted', 'running')`);
    }
    yield* compareRunDay(sql, event.taskId);
  }
  // The midnight stop is linday's own, also inside a command the sync issued.
  const ownChange = (event: DomainEvent) => !isEverhourOrigin(commandOrigin) || (event._tag === "TimerStopped" && event.midnight);
  for (const event of events) {
    if (!ownChange(event)) continue;
    if (event._tag === "TimerStarted") {
      yield* run(sql`
          INSERT INTO everhour_timer_runs (task_id, started_at_ms, phase)
          VALUES (${event.taskId}, ${event.atMs}, 'wanted')`);
    } else if (event._tag === "TimerStopped" || event._tag === "TimerDiscarded") {
      // Not deleted: its start may be on its way to Everhour right now.
      yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'cancelled' WHERE task_id = ${event.taskId} AND phase = 'wanted'`);
      yield* run(sql`
          UPDATE everhour_timer_runs SET phase = 'stopping' WHERE task_id = ${event.taskId} AND phase = 'running'`);
    }
  }
});

/**
 * After an import: the bookings, their shares and the timer runs pointed at
 * the replaced tasks. The imported time counts as booked again, as at
 * connect: what was tracked before is taken to be in Everhour already. The
 * history imports are forgotten: the backup's entries and tasks are not what
 * they made, so none can be taken back as one any more (the entries stay).
 */
const redoBookings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* run(sql`DELETE FROM everhour_import_made`);
  yield* run(sql`DELETE FROM everhour_imports`);
  yield* run(sql`DELETE FROM everhour_bookings`);
  yield* run(sql`DELETE FROM everhour_booking_shares`);
  yield* run(sql`DELETE FROM everhour_timer_runs`);
  yield* baselineBookings;
}).pipe(Effect.withSpan("Everhour.redoBookings"));

/** Everhour owns no task fields; the time it pulls is its own. */
export const everhourDescriptor: IntegrationDescriptor = {
  id: EVERHOUR,
  displayName: "Everhour",
  ownedTaskFields: {},
  ownsPulledTime: true,
  onChange: recordChanges,
  tables: [
    "everhour_task_links",
    "everhour_bookings",
    "everhour_booking_shares",
    "everhour_timer_runs",
    "everhour_records",
    "everhour_days",
    "everhour_account",
    "everhour_import_made",
    "everhour_imports",
  ],
  onImport: redoBookings,
};
