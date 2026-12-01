import * as Subscription from "@effect/ui/Subscription";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Admin } from "@/data/Admin";
import { AutomaticBackups } from "@/data/backups";

/**
 * Writes today's automatic backup unless there is one: the manual export's
 * JSON, written by the desktop app into its `backups` folder (which keeps the
 * last 14). A write that fails is tried again every hour until it succeeds or
 * the day changes. Nothing in a browser.
 */
export const ensureDailyBackup = Effect.fn("ensureDailyBackup")(function* (today: string) {
  const backups = yield* AutomaticBackups;
  if (!backups.available) return false;
  const write = Effect.gen(function* () {
    const status = yield* backups.status;
    if (status?.days.includes(today) === true) return false;
    const { json } = yield* (yield* Admin).exportJson;
    return yield* backups.writeDaily(today, json);
  });
  // Retried without end, so it cannot fail; the day change ends it.
  return yield* write.pipe(Effect.retry(Schedule.spaced("1 hour")), Effect.orDie);
});

/** Today's backup, at launch and after every day change (the root keys it on today). */
export const dailyBackup = (today: string) =>
  Subscription.make("dailyBackup", today, () => Stream.fromEffect(ensureDailyBackup(today)).pipe(Stream.drain));
