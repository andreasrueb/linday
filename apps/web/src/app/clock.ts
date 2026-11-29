import * as Command from "@effect/ui/Command";
import * as Query from "@effect/ui/Query";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { nextTick, type Tick } from "@/lib/tick";

/*
 * The time as components see it. `update` and `view` stay pure, so a
 * component declares `now` among its queries, with the `Tick` that says when
 * what it shows changes (`lib/tick.ts`), and reads `$.queries.now`. Every
 * watcher of one `Tick` shares one stream and so one timer, and a screen is
 * drawn again only when its text would change.
 */

/** The time now, then again whenever `tick` says, until it says no more. */
export const nowStream = (tick: Tick): Stream.Stream<number> =>
  Stream.paginate(0, (wakeAtMs: number) =>
    Effect.gen(function* () {
      const beforeMs = yield* Clock.currentTimeMillis;
      if (wakeAtMs > beforeMs) yield* Effect.sleep(wakeAtMs - beforeMs);
      const nowMs = yield* Clock.currentTimeMillis;
      return [[nowMs], Option.fromNullishOr(nextTick(nowMs, tick))] as const;
    }),
  );

/** The current time on the Effect `Clock`, in epoch milliseconds, read again as `Tick` says. */
export class GetNow extends Query.StreamService<GetNow>()("clock/GetNow", {
  args: { since: Schema.Number, from: Schema.optional(Schema.Number), until: Schema.optional(Schema.Number) },
  success: Schema.Number,
  // Nobody watching, nothing ticks.
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer((tick: Tick) => nowStream(tick));
}

/**
 * The current time, read once for a write that needs it to the millisecond,
 * such as time typed as minutes up to now. What is shown reads `GetNow`.
 */
export const ReadClock = Command.make("clock/ReadClock", {}, () => Clock.currentTimeMillis);
