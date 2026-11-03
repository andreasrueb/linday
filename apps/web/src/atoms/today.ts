import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { millisUntilNextDay, today } from "@/data/time";
import { runtime } from "./runtime";

/** Wait until just after the next local midnight, then read the date. */
const nextDay = Effect.gen(function* () {
  const now = yield* DateTime.nowInCurrentZone;
  yield* Effect.sleep(Duration.millis(millisUntilNextDay(now) + 1000));
  return yield* today;
});

const localDayNow = () =>
  DateTime.formatIsoDate(DateTime.setZone(DateTime.nowUnsafe(), DateTime.zoneMakeLocal()));

/**
 * Today's local date (YYYY-MM-DD). It changes at midnight, and is re-read
 * whenever the window regains focus, since timers in background tabs and
 * during sleep fire late.
 */
export const todayAtom = runtime
  .atom(Stream.concat(Stream.fromEffect(today), Stream.forever(Stream.fromEffect(nextDay))).pipe(Stream.changes), {
    initialValue: localDayNow(),
  })
  .pipe(Atom.refreshOnWindowFocus, Atom.keepAlive, Atom.withLabel("today"));

/** Today's local date, updating at midnight. */
export function useToday(): string {
  return AsyncResult.getOrElse(useAtomValue(todayAtom), localDayNow);
}
