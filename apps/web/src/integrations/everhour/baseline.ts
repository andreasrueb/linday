import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { run } from "@/data/rows";

/**
 * Counts every task day linday already holds as booked in Everhour, each
 * entry rounded up to whole minutes as Everhour books a timer run: that time
 * was tracked in Everhour before linday was connected, or before the data was
 * imported. Days that already have a booking keep it, so
 * reconnecting never sends anything twice and never forgets unsent time.
 */
export const baselineBookings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* run(sql`
    INSERT INTO everhour_bookings (task_id, day, booked_s, state)
    SELECT task_id, day, SUM((duration_ms + 59999) / 60000) * 60, 'synced'
    FROM time_entries
    WHERE source != 'integration'
    GROUP BY task_id, day
    ON CONFLICT (task_id, day) DO NOTHING`);
}).pipe(Effect.withSpan("Everhour.baselineBookings"));
