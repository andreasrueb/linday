import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import { CommandRejected } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { localTimeToMs } from "@/lib/time";
import { RunCommand } from "../io/tasks";
import { RunningTimerBannerNoDeps } from "./RunningTimerBanner";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const HOUR = 3_600_000;
const zone = DateTime.zoneMakeLocal();
/** 20:00 on Monday, local time: a timer started late and forgotten past midnight. */
const startedMs = localTimeToMs("2026-11-02", "20:00", zone)!;
const running = { taskId: "t1", title: "Write the report", runningSinceMs: startedMs };
const banner = HtmlLocator.role("status");
const stoppedAt = HtmlLocator.label("Stopped at");

test("scene: a timer running for 3 hours is offered a stop at a time typed on the day it started", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RunningTimerBannerNoDeps, {});
      s.loaded("running", running).loaded("now", startedMs + 3 * HOUR - 1000);
      // The clock is read again when the 3 hours are up, not before.
      expect(s.queryInfo.find((query) => query.name === "now")?.args).toEqual({
        since: startedMs,
        from: startedMs + 3 * HOUR,
      });
      s.expect(banner).toBeAbsent();

      // 23:00: three hours.
      s.loaded("now", startedMs + 3 * HOUR);
      s.expect(banner).toExist();

      // Tuesday 01:00: the timer stopped at midnight, so it counts 4 hours, not 5.
      s.loaded("now", startedMs + 5 * HOUR);
      s.expect(Locator.inside(banner, Locator.text("“Write the report” has been running since 20:00 (4h)."))).toExist();

      // 23:30 is Monday's, the day it started, not Tuesday's (which is still to come).
      s.type(stoppedAt, "23:30")
        .click(HtmlLocator.role("button", { name: "Stop at" }))
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "Pause", taskId: "t1", atMs: startedMs + 3.5 * HOUR },
      });
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "InvalidInterval" } }));
      s.expect(HtmlLocator.role("alert")).toHaveText("Pick a time after the start and not in the future.");
      // The typed time stays, to be corrected.
      s.expect(stoppedAt).toHaveValue("23:30");
    }),
  ));

test("scene: Stop at waits for a valid time, and Stop now pauses at once", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RunningTimerBannerNoDeps, {});
      s.loaded("running", running).loaded("now", startedMs + 4 * HOUR);
      s.type(stoppedAt, "25:00")
        .expect(HtmlLocator.role("button", { name: "Stop at" }))
        .toBeDisabled();

      s.click(HtmlLocator.role("button", { name: "Stop now" })).expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "Pause", taskId: "t1" } });
      s.resolve(RunCommand, undefined);
      s.loaded("running", null).expect(banner).toBeAbsent();
    }),
  ));

test("scene: a time typed and refused for one forgotten timer is gone when the next one is offered a stop", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RunningTimerBannerNoDeps, {});
      s.loaded("running", running).loaded("now", startedMs + 4 * HOUR);
      s.type(stoppedAt, "23:30")
        .click(HtmlLocator.role("button", { name: "Stop at" }))
        .expectExact(RunCommand);
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "InvalidInterval" } }));
      s.expect(HtmlLocator.role("alert")).toExist();

      // The timer was stopped elsewhere; the next day another one is forgotten.
      const nextMs = startedMs + 24 * HOUR;
      s.loaded("running", { taskId: "t2", title: "Plan the week", runningSinceMs: nextMs }).loaded("now", nextMs + 3 * HOUR);
      s.expect(banner)
        .toExist()
        .expect(stoppedAt)
        .toHaveValue("")
        .expect(HtmlLocator.role("alert"))
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Stop at" }))
        .toBeDisabled();
    }),
  ));

test("scene: a timer started at 22:00 is not offered a stop at 02:00: it stopped at midnight after 2 hours", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RunningTimerBannerNoDeps, {});
      const lateMs = localTimeToMs("2026-11-02", "22:00", zone)!;
      s.loaded("running", { ...running, runningSinceMs: lateMs }).loaded("now", lateMs + 4 * HOUR);
      s.expect(banner).toBeAbsent();
    }),
  ));
