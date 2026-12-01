import * as Subscription from "@effect/ui/Subscription";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

/*
 * The app reads the system's time zone once, at launch (`AppLayer`, and the
 * views' module-level zones), and runs for weeks: closing the window only
 * hides it. When the system's zone changes (a journey, a move, the setting
 * changed), "today", the midnight stop and every time shown would stay in the
 * old zone, so the app reloads: everything is read again in the new zone.
 * A daylight-saving change keeps the zone (e.g. Europe/Zurich) and needs none.
 */

/** Reads the system's time zone now, by its IANA name; tests replace it. */
export const SystemZone = Context.Reference<() => string>("app/SystemZone", {
  defaultValue: () => () => Intl.DateTimeFormat().resolvedOptions().timeZone,
});

/** Whether the system's zone is no longer the one the app runs in. */
export const systemZoneChanged = Effect.gen(function* () {
  const running = yield* DateTime.CurrentTimeZone;
  const system = (yield* SystemZone)();
  return DateTime.zoneToString(running) !== system;
});

/**
 * Ends with one element once the system's zone changed, checked every minute:
 * the window may stay hidden (and unfocused) for days. Focus checks at once
 * (`ReadToday`).
 */
export const systemZoneChange = Stream.fromEffectSchedule(systemZoneChanged, Schedule.spaced("1 minute")).pipe(
  Stream.filter((changed) => changed),
  Stream.take(1),
);

/** Emits `message` once the system's zone changed. */
export const watchSystemZone = <Msg>(message: Msg) =>
  Subscription.make("systemZone", systemZoneChange.pipe(Stream.as(message)));
