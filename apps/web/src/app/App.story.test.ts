import { expect, test } from "bun:test";
import * as Component from "effect/ui/Component";
import * as Router from "effect/ui/Router";
import * as Story from "effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { AppMessage, AppNoDeps, ReadToday } from "./App";
import { SyncLinear } from "../io/linear";
import { StartDay, StartDayFailed } from "../io/tasks";
import { ReloadPage } from "./reload";
import { AppRoute } from "./routes";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const MONDAY = "2026-11-02";
const TUESDAY = "2026-11-03";
const midnight = (day: string) => `midnight:"${day}"`;
const FOCUS = 'effect/ui/html/window:"focus"';

/** The app started on Monday. */
const started = Effect.gen(function* () {
  const s = yield* Story.make(AppNoDeps, { route: AppRoute.Today() });
  s.expectExact(StartDay).resolve(StartDay, MONDAY).loaded("linear", Option.none());
  return s;
});

test("story: past midnight the day is started again, and the wait for the next midnight follows the new day", () =>
  run(
    Effect.gen(function* () {
      const s = yield* started;
      expect(s.model.today).toBe(MONDAY);
      expect(s.subscriptions).toContain(midnight(MONDAY));

      s.subscription(midnight(MONDAY), AppMessage.PassedMidnight()).expectExact(StartDay).resolve(StartDay, TUESDAY);
      expect(s.model.today).toBe(TUESDAY);
      // A wait keyed on Monday would end at once again, or never re-arm.
      expect(s.subscriptions).toContain(midnight(TUESDAY));
      expect(s.subscriptions).not.toContain(midnight(MONDAY));
    }),
  ));

test("story: back in the window, the day is started again only when the date changed meanwhile", () =>
  run(
    Effect.gen(function* () {
      const s = yield* started;

      // Same day: no day change, only the Linear sync a focus asks for.
      s.subscription(FOCUS, AppMessage.FocusedWindow())
        .expectExact(ReadToday, SyncLinear)
        .resolve(SyncLinear, Component.noop)
        .resolve(ReadToday, AppMessage.CompletedReadToday({ today: MONDAY }))
        .expectNone();

      // Woken on Tuesday (the midnight wait fired late, during sleep): the day starts.
      s.subscription(FOCUS, AppMessage.FocusedWindow())
        .resolve(SyncLinear, Component.noop)
        .resolve(ReadToday, AppMessage.CompletedReadToday({ today: TUESDAY }))
        .expectExact(StartDay)
        .resolve(StartDay, TUESDAY);
      expect(s.model.today).toBe(TUESDAY);
    }),
  ));

test("story: when the system's time zone changed, seen on focus or by the watch, the app reloads in the new zone", () =>
  run(
    Effect.gen(function* () {
      const s = yield* started;
      expect(s.subscriptions).toContain("systemZone");
      s.subscription(FOCUS, AppMessage.FocusedWindow())
        .resolve(SyncLinear, Component.noop)
        .resolve(ReadToday, AppMessage.ChangedSystemZone())
        .expectExact(ReloadPage)
        .resolve(ReloadPage, Component.noop);
      s.subscription("systemZone", AppMessage.ChangedSystemZone()).expectExact(ReloadPage).resolve(ReloadPage, Component.noop);
    }),
  ));

test("story: nothing waits for midnight or syncs before the data is open and the day started", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, { route: AppRoute.Today() });
      expect(s.subscriptions.filter((key) => key !== "effect/ui/Router")).toEqual([]);
      s.resolve(StartDay, MONDAY).loaded("linear", Option.none());
      expect(s.subscriptions).toContain("linearAutoSync");
    }),
  ));

test("story: a day change that fails after launch keeps the app with a notice; Retry starts the day, and the notice goes", () =>
  run(
    Effect.gen(function* () {
      const s = yield* started;
      s.subscription(midnight(MONDAY), AppMessage.PassedMidnight())
        .expectExact(StartDay)
        .fail(StartDay, new StartDayFailed({ reason: "SqlError: disk I/O error" }));
      expect({ today: s.model.today, failure: s.model.failure, dayFailure: s.model.dayFailure }).toEqual({
        today: MONDAY,
        failure: null,
        dayFailure: "SqlError: disk I/O error",
      });

      s.send(AppMessage.ClickedRetryStartDay()).expectExact(StartDay).resolve(StartDay, TUESDAY);
      expect({ today: s.model.today, failure: s.model.failure, dayFailure: s.model.dayFailure }).toEqual({
        today: TUESDAY,
        failure: null,
        dayFailure: null,
      });
    }),
  ));

test("story: a day that cannot be started at launch shows the error screen", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, { route: AppRoute.Today() });
      s.expectExact(StartDay).fail(StartDay, new StartDayFailed({ reason: "SqlError: disk I/O error" }));
      expect({ today: s.model.today, failure: s.model.failure, dayFailure: s.model.dayFailure }).toEqual({
        today: null,
        failure: { kind: "unknown", reason: "SqlError: disk I/O error" },
        dayFailure: null,
      });
    }),
  ));

test("story: the balance's own address opens Review with the balance, and Review opens on the days otherwise", () =>
  run(
    Effect.gen(function* () {
      // Opened at the address the balance on Today and Week links to.
      const direct = yield* Story.make(AppNoDeps, { route: AppRoute.Balance() });
      direct.expectExact(StartDay, Router.Replace).resolve(StartDay, MONDAY).loaded("linear", Option.none());
      expect(direct.pending.map((pending) => pending.command.args)).toEqual([{ route: AppRoute.Review() }]);
      direct.resolve(Router.Replace, "navigated");
      expect(direct.model.reviewMode).toBe("balance");

      // Followed from inside the app: the same, whatever Review showed last.
      const s = yield* started;
      expect(s.model.reviewMode).toBe("days");
      s.send(AppMessage.ChangedRoute({ route: AppRoute.Balance() })).expectExact(Router.Replace);
      expect(s.pending.map((pending) => pending.command.args)).toEqual([{ route: AppRoute.Review() }]);
      s.resolve(Router.Replace, "navigated").send(AppMessage.ChangedRoute({ route: AppRoute.Review() }));
      expect([s.model.reviewMode, s.model.route]).toEqual(["balance", AppRoute.Review()]);
    }),
  ));
