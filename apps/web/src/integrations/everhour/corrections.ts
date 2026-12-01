import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { run } from "@/data/rows";
import type { Bookings } from "./bookings";
import type { EverhourContext, Session } from "./context";
import { EverhourError, isRefusal, type TimeRecord } from "./EverhourApi";
import type { Links } from "./links";
import {
  correctionFor,
  everhourStamp,
  lastHistoryId,
  lostNote,
  PENDING_SLACK_MS,
  pendingOutcome,
  refusalNote,
  retryAtMs,
  runShares,
  takeBackFrom,
  unreadRunNote,
} from "./plan";
import { BOOKINGS, type BookingRow, DAYS } from "./store";

/*
 * linday's own changes go to Everhour as corrections of whole minutes:
 * `everhour_bookings` keeps, per task and day, linday's share of Everhour's
 * record, and a day whose share differs from linday's time is sent. A lost
 * answer is looked up in the record's history; a refused day waits and is
 * sent again.
 */

type Outcome =
  | {
      readonly bookedDelta: number;
      readonly state: "synced";
      /** The Everhour task the change went to or came off. */
      readonly on?: string;
      /** Part of the change is still to make (time to take back from another Everhour task). */
      readonly more?: boolean;
      /** Time added: Everhour's day total grew by `bookedDelta` too. */
      readonly added?: boolean;
    }
  | { readonly state: "refused"; readonly error: EverhourError };

const SYNCED = { bookedDelta: 0, state: "synced" } as const;

export const makeCorrections = (ctx: EverhourContext, links: Links, bookings: Bookings) => {
  const { sql, api, transactional, invalidate, store, requestSync, recordFor, retryAllRefused } = ctx;

  /**
   * Ends a correction: the booked amount moves, and the day is settled
   * unless it changed meanwhile, or more is still to send. A refused day
   * waits longer with each refusal in a row before it is sent again; one
   * Everhour closed for good is not sent again by itself.
   */
  const settle = Effect.fnUntraced(function* (row: BookingRow, outcome: Outcome) {
    const now = yield* Clock.currentTimeMillis;
    const refused = outcome.state === "refused";
    const refusals = refused ? row.refusals + 1 : 0;
    const retryAt = refused ? retryAtMs(now, refusals, outcome.error.reason) : null;
    const note = refused ? refusalNote(outcome.error) : null;
    const bookedDelta = refused ? 0 : outcome.bookedDelta;
    const settled = refused || outcome.more !== true;
    yield* Effect.gen(function* () {
      yield* run(sql`
        UPDATE everhour_bookings
        SET booked_s = booked_s + ${bookedDelta},
            pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL,
            state = CASE WHEN version = ${row.version} AND ${settled ? 1 : 0} = 1 THEN ${outcome.state} ELSE 'dirty' END,
            note = CASE WHEN version = ${row.version} THEN ${note} ELSE NULL END,
            refusals = ${refusals}, retry_at_ms = ${retryAt}
        WHERE task_id = ${row.taskId} AND day = ${row.day}`);
      if (!refused && outcome.on !== undefined) yield* bookings.moveShare(row.taskId, row.day, outcome.on, bookedDelta);
      if (!refused && outcome.added === true) {
        // The day's total holds it from now, as the booking does, not only
        // from the next pull: the balance takes a running timer's booked part
        // off the total (`runBookedSeconds`).
        yield* run(sql`UPDATE everhour_days SET seconds = seconds + ${bookedDelta} WHERE day = ${row.day}`);
        yield* invalidate(DAYS);
      }
      yield* invalidate(BOOKINGS);
    }).pipe(transactional);
  });

  /** linday's share of a day: its closed entries, and `earlyS` of a timer still running. */
  const localOf = Effect.fnUntraced(function* (row: BookingRow, earlyS: number) {
    return (yield* bookings.localS(row.taskId, row.day)) + earlyS;
  });

  /**
   * Sends one day's correction: time added goes to `everhourTaskId`, the
   * task's Everhour task now; time taken back comes off where it was
   * booked, one Everhour task at a time. Returns whether more is to send.
   * Fails only when Everhour cannot be reached.
   */
  const correct = Effect.fnUntraced(function* (session: Session, row: BookingRow, everhourTaskId: string, earlyS: number) {
    let booked = row.bookedS;
    if (row.pendingDeltaS !== null && row.pendingSince !== null) {
      const pending = { deltaS: row.pendingDeltaS, since: row.pendingSince, after: row.pendingAfter };
      const sentTo = row.pendingTaskId ?? everhourTaskId;
      const record = yield* recordFor(session, sentTo, row.day);
      // No record: the change created none, so it did not arrive.
      const outcome = Option.match(record, {
        onNone: () => "missing" as const,
        onSome: (found) => pendingOutcome(found.history, pending, session.userId),
      });
      if (outcome === "unknown") {
        yield* bookings
          .askToCheck(row.taskId, row.day, pending.deltaS === 0 ? unreadRunNote : lostNote(pending.deltaS))
          .pipe(transactional);
        return false;
      }
      if (outcome === "arrived") booked += pending.deltaS;
      yield* Effect.gen(function* () {
        yield* run(sql`
          UPDATE everhour_bookings
          SET booked_s = ${booked}, pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL
          WHERE task_id = ${row.taskId} AND day = ${row.day}`);
        if (outcome === "arrived") yield* bookings.moveShare(row.taskId, row.day, sentTo, pending.deltaS);
      }).pipe(transactional);
    }
    const delta = correctionFor(yield* localOf(row, earlyS), booked);
    const settled = { ...row, bookedS: booked };
    if (delta === 0) {
      yield* settle(settled, SYNCED);
      return false;
    }

    const markPending = (deltaS: number, sentTo: string, after: number | null) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        run(sql`
          UPDATE everhour_bookings
          SET pending_delta_s = ${deltaS}, pending_since = ${everhourStamp(now - PENDING_SLACK_MS)},
              pending_task_id = ${sentTo}, pending_after = ${after}
          WHERE task_id = ${row.taskId} AND day = ${row.day}`).pipe(transactional),
      );

    if (delta > 0) {
      // The record's newest change before this one: a lost answer is looked up after it.
      const before = yield* recordFor(session, everhourTaskId, row.day);
      const after = Option.match(before, {
        onNone: () => 0,
        onSome: (found) => (found.history === null ? null : lastHistoryId(found.history)),
      });
      yield* markPending(delta, everhourTaskId, after);
      const sent = yield* api
        .addTime(session.key, { userId: session.userId, taskId: everhourTaskId, day: row.day, seconds: delta })
        .pipe(
          Effect.as(Option.none<EverhourError>()),
          Effect.catchIf(isRefusal, (error) => Effect.succeed(Option.some(error))),
        );
      yield* settle(
        settled,
        Option.match(sent, {
          onNone: (): Outcome => ({ bookedDelta: delta, state: "synced", on: everhourTaskId, added: true }),
          onSome: (error): Outcome => ({ state: "refused", error }),
        }),
      );
      return false;
    }

    // Taking time back: off the Everhour task it was booked to. Everhour
    // cannot subtract, so the record is set. What Everhour no longer holds
    // is not taken back twice, and time added there meanwhile (seen in the
    // history) is put back on top.
    const from = takeBackFrom(yield* store.loadShares({ taskId: row.taskId, day: row.day }), everhourTaskId, booked);
    if (from === null) {
      yield* settle(settled, { bookedDelta: delta, state: "synced" });
      return false;
    }
    const take = Math.max(delta, -from.availableS);
    const more = take !== delta;
    const record = yield* recordFor(session, from.everhourTaskId, row.day);
    if (Option.isNone(record) || record.value.seconds === 0) {
      yield* settle(settled, { bookedDelta: take, state: "synced", on: from.everhourTaskId, more });
      return more;
    }
    if (record.value.locked) {
      const reasons = record.value.lockReasons;
      const error = new EverhourError({
        reason: reasons.includes("date") ? "dateLocked" : "locked",
        message: reasons.length > 0 ? `locked (${reasons.join(", ")})` : "locked",
      });
      yield* settle(settled, { state: "refused", error });
      return false;
    }
    const target = Math.max(0, record.value.seconds + take);
    yield* markPending(take, from.everhourTaskId, record.value.history === null ? null : lastHistoryId(record.value.history));
    const updated = yield* api.setTime(session.key, record.value.id, target).pipe(
      Effect.map((result): TimeRecord | EverhourError => result),
      Effect.catchIf(isRefusal, (error) => Effect.succeed(error)),
    );
    if (updated instanceof EverhourError) {
      yield* settle(settled, { state: "refused", error: updated });
      return false;
    }
    const last = updated.history?.[updated.history.length - 1];
    const addedMeanwhile = last?.previousTime == null ? 0 : last.previousTime - record.value.seconds;
    if (addedMeanwhile > 0) yield* api.setTime(session.key, record.value.id, target + addedMeanwhile);
    yield* settle(settled, { bookedDelta: take, state: "synced", on: from.everhourTaskId, more });
    return more;
  });

  /**
   * The refused days due to be sent again, or after "Sync now" all that may
   * lift: they stay refused, and so in front of the user, until Everhour
   * takes the change.
   */
  const refusedToTry = Effect.gen(function* () {
    const all = yield* Ref.getAndSet(retryAllRefused, false);
    return yield* store.loadRetries({ dueBy: all ? null : yield* Clock.currentTimeMillis });
  });

  /**
   * Sends the corrections of every changed day, and of the refused days
   * when they are due again. A task whose Everhour timer runs is compared
   * with the part of linday's timer before it (Everhour's timer books the
   * rest when it stops); one whose run is being started or stopped waits
   * until it is settled.
   */
  const sendCorrections = Effect.fnUntraced(function* (session: Session) {
    const { busy, early } = runShares(yield* store.loadRuns());
    for (const row of [...(yield* store.loadDirty()), ...(yield* refusedToTry)]) {
      if (busy.has(row.taskId)) continue;
      const earlyS = early.get(`${row.taskId}|${row.day}`) ?? 0;
      // A day that matches needs no Everhour task, and no request.
      if (row.pendingDeltaS === null && correctionFor(yield* localOf(row, earlyS), row.bookedS) === 0) {
        yield* settle(row, SYNCED);
        continue;
      }
      const link = yield* links.linkFor(session, row.taskId);
      if (link === null || link.everhourTaskId === null) continue;
      // Time taken back from several Everhour tasks goes one task at a time.
      let more = yield* correct(session, row, link.everhourTaskId, earlyS);
      for (let turn = 0; more && turn < 10; turn++) {
        const next = yield* store.loadBooking({ taskId: row.taskId, day: row.day });
        if (Option.isNone(next)) break;
        more = yield* correct(session, next.value, link.everhourTaskId, earlyS);
      }
    }
  });

  const resolve = Effect.fn("EverhourSync.resolve")(function* (taskId: string, day: string, how: "accept" | "retry") {
    yield* Effect.gen(function* () {
      if (how === "accept") {
        const localS = yield* bookings.localS(taskId, day);
        yield* run(sql`
          UPDATE everhour_bookings
          SET booked_s = ${localS}, state = 'synced', note = NULL, pending_delta_s = NULL, pending_since = NULL,
              pending_task_id = NULL, pending_after = NULL, refusals = 0, retry_at_ms = NULL
          WHERE task_id = ${taskId} AND day = ${day}`);
      } else {
        // A change linday could not tell arrived: the user checked it did not, so it is sent again.
        yield* run(sql`
          UPDATE everhour_bookings
          SET state = 'dirty', note = NULL,
              pending_delta_s = NULL, pending_since = NULL, pending_task_id = NULL, pending_after = NULL
          WHERE task_id = ${taskId} AND day = ${day}`);
      }
      yield* invalidate(BOOKINGS);
    }).pipe(transactional);
    if (how === "retry") yield* requestSync;
  });

  return { sendCorrections, resolve };
};
