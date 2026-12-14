import { type Command, dayOf, TimeOff } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { findAll, run } from "@/data/rows";
import { addDays } from "@/lib/time";
import { type EverhourContext, origin, type Session } from "./context";
import { isNoAccess } from "./EverhourApi";
import { EVERHOUR } from "./plan";
import { CONNECTIONS } from "./store";
import { TIME_OFF_DAYS_AHEAD, TIME_OFF_DAYS_BACK } from "./timeOff";

/*
 * The user's approved time off is read about once an hour and replaces what
 * linday has of Everhour's, so an entry moved or cancelled in Everhour is
 * moved or gone here. linday never writes time off to Everhour.
 */

/** How long time off read from Everhour is good for; it rarely changes. */
const TIME_OFF_EVERY_MS = 60 * 60_000;

/** Every day, for removing all of Everhour's time off. */
const ALL_DAYS = { from: "1970-01-01", to: "9999-12-31" };

/** The command that removes all of Everhour's time off, and leaves every other source's. */
export const removeAllTimeOff: Command = { _tag: "ReplaceTimeOff", source: EVERHOUR, ...ALL_DAYS, entries: [] };

/**
 * The command that removes Everhour's time off from `today` on and keeps the
 * days before, of the time off `saved`: an entry that runs into today ends
 * the day before. Past time off is what Everhour recorded, and counts in the
 * balance as it did; connecting the same account again reads back only the
 * last `TIME_OFF_DAYS_BACK` days, so older days removed here would be lost.
 * Today and later are no longer kept current, so they go.
 */
export const removeTimeOffFrom = (saved: ReadonlyArray<TimeOff>, today: string): Command => ({
  _tag: "ReplaceTimeOff",
  source: EVERHOUR,
  from: today,
  to: ALL_DAYS.to,
  entries: saved
    .filter((timeOff) => timeOff.source === EVERHOUR && timeOff.startDay < today && timeOff.endDay >= today)
    .map(({ source: _, ...entry }) => ({ ...entry, endDay: addDays(today, -1) })),
});

export const makeTimeOffSync = (ctx: EverhourContext) => {
  const { sql, api, commands, zone, transactional, invalidate, store, encodeSettings, timeOffAsked } = ctx;

  /** Notes on the connection whether Everhour lets the account read time off, when that changed. */
  const noteTimeOffAccess = Effect.fnUntraced(function* (unavailable: boolean) {
    const current = yield* store.loadConnection();
    if (Option.isNone(current) || (current.value.settings.timeOffUnavailable === true) === unavailable) return;
    const settings = yield* encodeSettings({
      userId: current.value.settings.userId,
      userName: current.value.settings.userName,
      teamName: current.value.settings.teamName,
      ...(unavailable ? { timeOffUnavailable: true } : {}),
    });
    yield* Effect.gen(function* () {
      yield* run(sql`UPDATE integration_connections SET settings = ${settings} WHERE integration_id = ${EVERHOUR}`);
      yield* invalidate(CONNECTIONS);
    }).pipe(transactional);
  });

  /**
   * Reads the user's time off, at most once per `TIME_OFF_EVERY_MS`, and
   * replaces what linday has of Everhour's in the days asked about. When
   * the read fails nothing is written: what is saved stays, since a failed
   * answer does not say that the time off is gone. It never fails the
   * sync; the problem is returned as a notice until a read works again.
   * An account Everhour does not let read time off (403, 404) has none:
   * that is no problem, the connection says so once (`timeOffUnavailable`).
   */
  const pullTimeOff = Effect.fnUntraced(function* (session: Session) {
    const now = yield* Clock.currentTimeMillis;
    const asked = yield* Ref.get(timeOffAsked);
    if (asked !== null && now - asked.atMs < TIME_OFF_EVERY_MS) return asked.problem;
    const today = dayOf(now, zone);
    const range = { from: addDays(today, -TIME_OFF_DAYS_BACK), to: addDays(today, TIME_OFF_DAYS_AHEAD) };
    const read = yield* api.timeOff(session.key, session.userId, range.from, range.to).pipe(
      Effect.flatMap((entries) => commands.execute({ _tag: "ReplaceTimeOff", source: EVERHOUR, ...range, entries }, origin)),
      Effect.as({ problem: null, unavailable: false as boolean | null }),
      Effect.catch((error) =>
        Effect.succeed(
          error._tag === "EverhourError" && isNoAccess(error)
            ? { problem: null, unavailable: true }
            : {
                problem: `Time off could not be read from Everhour, so it may be out of date. (${
                  error._tag === "EverhourError" ? error.message : error.reason._tag
                })`,
                // A failure says nothing about access.
                unavailable: null,
              },
        ),
      ),
    );
    if (read.unavailable !== null) yield* noteTimeOffAccess(read.unavailable);
    yield* Ref.set(timeOffAsked, { atMs: now, problem: read.problem });
    return read.problem;
  });

  const everhourTimeOff = findAll({
    Request: Schema.Void,
    Result: TimeOff,
    execute: () => sql`SELECT * FROM time_off WHERE source = ${EVERHOUR} ORDER BY start_day, source_id`,
  });

  /**
   * At disconnect: removes Everhour's time off from today on, which nothing
   * keeps current any more, and keeps the days before (`removeTimeOffFrom`).
   */
  const keepPastTimeOff = Effect.fnUntraced(function* () {
    const today = dayOf(yield* Clock.currentTimeMillis, zone);
    yield* commands.execute(removeTimeOffFrom(yield* everhourTimeOff(), today), origin);
  });

  return { pullTimeOff, keepPastTimeOff };
};

export type TimeOffSync = ReturnType<typeof makeTimeOffSync>;
