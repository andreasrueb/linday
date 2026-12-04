import { test } from "bun:test";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { DAY } from "../board/testBoard";
import { TrackWidth } from "../ui/trackWidth";
import { BalanceChart } from "./BalanceChart";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const day = (date: string, balanceMinutes: number) => ({
  day: date,
  scheduledMinutes: 480,
  offMinutes: 0,
  targetMinutes: 480,
  workedMinutes: 480,
  correctionMinutes: 0,
  balanceMinutes,
});

// 252 wide: the days sit at 44, 144 and 244 from the chart's left edge.
const days = [day("2026-10-31", -180), day("2026-11-01", 0), day("2026-11-02", 720)];

const chart = HtmlLocator.role("img");

const rect = (left: number) =>
  Option.some({ x: left, y: 0, width: 252, height: 170, top: 0, right: left + 252, bottom: 170, left });

test("scene: the day hovered is found from the chart's own left edge, read as the pointer comes in", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BalanceChart, { days, today: DAY });
      // Nothing is drawn until the width is known.
      s.expect(chart).toBeAbsent().mounted(TrackWidth, 252).expect(chart).toExist();

      // The chart starts 300 pixels into the window: 450 is 150 into it, the middle day.
      s.fire(chart, "pointerenter", { x: 450 }).expectExact(HtmlCommand.Measure);
      s.resolve(HtmlCommand.Measure, rect(300)).expect(Locator.text("Yesterday")).toExist();
      s.fire(chart, "pointermove", { x: 540 }).expect(Locator.text("Today")).toExist();

      // Moved with the page (the drawer opened): the next entry reads the edge again.
      s.fire(chart, "pointerleave").expect(Locator.text("Today")).toBeAbsent();
      s.fire(chart, "pointerenter", { x: 450 }).expectExact(HtmlCommand.Measure);
      s.resolve(HtmlCommand.Measure, rect(10)).expect(Locator.text("Today")).toExist();
    }),
  ));
