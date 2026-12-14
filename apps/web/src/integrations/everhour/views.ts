import { dayOf } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { addDays, mondayOf } from "@/lib/time";
import type { EverhourContext } from "./context";
import { correctionFor, runShares } from "./plan";
import { timerOf, weekDays } from "./status";

/** How many days back Settings lists Everhour time linday has no task for. */
const ELSEWHERE_DAYS = 7;

/** What the screens read of the sync: the days that need the user, and the status area. */
export const makeViews = (ctx: EverhourContext) => {
  const { zone, reached, store } = ctx;

  const attention = Effect.gen(function* () {
    const today = dayOf(yield* Clock.currentTimeMillis, zone);
    return {
      differences: yield* store.loadDifferences(),
      refused: yield* store.loadReview(),
      unmatched: yield* store.loadUnmatched(),
      elsewhere: yield* store.loadElsewhere(addDays(today, 1 - ELSEWHERE_DAYS)),
    };
  }).pipe(Effect.withSpan("EverhourSync.attention"));

  const status = Effect.gen(function* () {
    const today = dayOf(yield* Clock.currentTimeMillis, zone);
    const runs = yield* store.loadRuns();
    const { busy, early } = runShares(runs);
    let toSendS = 0;
    for (const row of yield* store.loadToSend()) {
      if (busy.has(row.taskId)) continue;
      toSendS += Math.abs(correctionFor(row.localS + (early.get(`${row.taskId}|${row.day}`) ?? 0), row.bookedS));
    }
    const monday = mondayOf(today);
    const range = { from: monday, to: addDays(monday, 6) };
    const totals = new Map((yield* store.loadDayTotals(range)).map((row) => [row.day, row.seconds]));
    const flagged = new Set((yield* store.loadFlaggedDays(range)).map((row) => row.day));
    const lastError = Option.match(yield* store.loadConnection(), { onNone: () => null, onSome: (row) => row.lastError });
    return {
      // Before the first sync of a session, a stored error says nothing new:
      // assume the quiet case until the sync that is about to run says more.
      reachable: Option.getOrElse(yield* Ref.get(reached), () => lastError === null),
      timer: timerOf(Option.getOrNull(yield* store.loadRunningLinked()), runs),
      toSendS,
      week: weekDays(today, totals, flagged),
    };
  }).pipe(Effect.withSpan("EverhourSync.status"));

  return { attention, status };
};
