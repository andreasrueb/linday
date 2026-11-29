import { expect, test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { NINE } from "../board/testBoard";
import { RunCommand } from "../io/tasks";
import { DesktopSyncMessage, DesktopSyncNoDeps, ShowContinueOfferInMenuBar, ShowTimerInMenuBar } from "./DesktopSync";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const MINUTE = 60_000;
const running = { taskId: "t1", title: "Write the report", runningSinceMs: NINE - 5 * MINUTE };
const keys = new Map([["t1", "ENG-58"]]);

test("story: the menu bar gets the running timer with its Linear key, only once both are loaded", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(DesktopSyncNoDeps, {});
      s.loaded("lastWorked", null);

      // The timer alone: the menu bar would show the title and then flip to the key.
      s.loaded("running", running).expectExact(ShowContinueOfferInMenuBar);
      expect(s.pending[0]?.command.args).toEqual({ offer: null });
      s.resolve(ShowContinueOfferInMenuBar, Component.noop);

      s.loaded("keys", keys).expectExact(ShowTimerInMenuBar);
      expect(s.pending[0]?.command.args).toEqual({ timer: { ...running, ticketKey: "ENG-58" } });
      s.resolve(ShowTimerInMenuBar, Component.noop);

      // Stopped: the menu bar is cleared.
      s.loaded("running", null).expectExact(ShowContinueOfferInMenuBar, ShowTimerInMenuBar);
      expect(s.pending[1]?.command.args).toEqual({ timer: null });
      s.resolve(ShowContinueOfferInMenuBar, Component.noop).resolve(ShowTimerInMenuBar, Component.noop);
    }),
  ));

test("story: a pause or continue from the menu bar runs for that task, and a refusal changes nothing", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(DesktopSyncNoDeps, {});
      s.loaded("lastWorked", null).loaded("keys", keys).loaded("running", running);
      s.resolve(ShowContinueOfferInMenuBar, Component.noop).resolve(ShowTimerInMenuBar, Component.noop);

      s.subscription("pauseRequests", DesktopSyncMessage.RequestedPauseFromMenuBar({ taskId: "t1" })).expectExact(
        RunCommand,
      );
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "Pause", taskId: "t1" } });
      // Stopped meanwhile: refused, and the menu bar is already up to date.
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "NotRunning", taskId: "t1" } })).expectNone();

      s.subscription("continueRequests", DesktopSyncMessage.RequestedContinueFromMenuBar({ taskId: "t2" })).expectExact(
        RunCommand,
      );
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "Start", taskId: "t2" } });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("story: after a pause the menu bar offers the task by its key, and clears the offer once the hour is over", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(DesktopSyncNoDeps, {});
      s.loaded("keys", keys).loaded("lastWorked", null).loaded("running", null);
      s.resolve(ShowContinueOfferInMenuBar, Component.noop).resolve(ShowTimerInMenuBar, Component.noop);

      s.loaded("lastWorked", { taskId: "t1", title: "Write the report", endedAtMs: NINE - 10 * MINUTE });
      // The clock is read now, and again only when the offer ends.
      const endsAtMs = NINE + 50 * MINUTE;
      expect(s.queryInfo.find((query) => query.name === "now")?.args).toEqual({
        since: endsAtMs,
        from: endsAtMs,
        until: endsAtMs,
      });
      s.loaded("now", NINE).expectExact(ShowContinueOfferInMenuBar);
      expect(s.pending[0]?.command.args).toEqual({ offer: { taskId: "t1", name: "ENG-58" } });
      s.resolve(ShowContinueOfferInMenuBar, Component.noop);

      s.loaded("now", endsAtMs).expectExact(ShowContinueOfferInMenuBar);
      expect(s.pending[0]?.command.args).toEqual({ offer: null });
      s.resolve(ShowContinueOfferInMenuBar, Component.noop);
    }),
  ));
