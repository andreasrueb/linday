import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { run } from "@/data/rows";
import type { EverhourContext } from "./context";
import { BOOKINGS, SHARES } from "./store";

/** The writes on `everhour_bookings` and its shares that timers and corrections both make. */
export const makeBookings = (ctx: EverhourContext) => {
  const { sql, invalidate, store } = ctx;

  /** Moves the part of a task day's booking that is on `everhourTaskId`, never below nothing. */
  const moveShare = Effect.fnUntraced(function* (taskId: string, day: string, everhourTaskId: string, seconds: number) {
    if (seconds === 0) return;
    yield* run(sql`
      INSERT INTO everhour_booking_shares (task_id, day, everhour_task_id, booked_s)
      VALUES (${taskId}, ${day}, ${everhourTaskId}, ${Math.max(0, seconds)})
      ON CONFLICT (task_id, day, everhour_task_id) DO UPDATE SET booked_s = MAX(0, booked_s + ${seconds})`);
    yield* invalidate(SHARES);
  });

  const addBooked = Effect.fnUntraced(function* (taskId: string, day: string, seconds: number, everhourTaskId: string) {
    yield* run(sql`
      INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
      VALUES (${taskId}, ${day}, ${seconds}, 'dirty', 1)
      ON CONFLICT (task_id, day) DO UPDATE SET booked_s = booked_s + ${seconds}, state = 'dirty', note = NULL`);
    yield* moveShare(taskId, day, everhourTaskId, seconds);
    yield* invalidate(BOOKINGS);
  });

  /**
   * Leaves a day to the user, with what linday could not tell in `note`:
   * shown with the refused days, sent again only when the user says so. A
   * lost correction stays noted, so no later sync sends it again by itself.
   */
  const askToCheck = Effect.fnUntraced(function* (taskId: string, day: string, note: string) {
    yield* run(sql`
      UPDATE everhour_bookings SET state = 'refused', note = ${note}, retry_at_ms = NULL
      WHERE task_id = ${taskId} AND day = ${day}`);
    yield* invalidate(BOOKINGS);
  });

  /** linday's share of a task day: its own closed entries, in whole minutes. */
  const localS = Effect.fnUntraced(function* (taskId: string, day: string) {
    return Option.match(yield* store.loadLocalS({ taskId, day }), { onNone: () => 0, onSome: (row) => row.total });
  });

  return { moveShare, addBooked, askToCheck, localS };
};

export type Bookings = ReturnType<typeof makeBookings>;
