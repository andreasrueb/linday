import { expect, test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import { evenSchedule } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { FROM_DAY_TYPE, TASK_TYPE } from "../board/drop";
import { boardItem, DAY, TOMORROW } from "../board/testBoard";
import { RunCommand } from "../io/tasks";
import { PlanningPageNoDeps } from "./PlanningPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const day = (name: string) => HtmlLocator.role("region", { name });
/** Wednesday, two days after `DAY`. */
const WEDNESDAY = "2026-11-04";

/** Today: a (1h estimate). Tomorrow: b. Tomorrow is a whole day off. */
const week = () =>
  Effect.map(HtmlScene.make(PlanningPageNoDeps, { today: DAY }), (s) =>
    s
      .loaded("planning", [
        { ...boardItem("a", 1), task: { ...boardItem("a", 1).task, estimateMinutes: 60 } },
        boardItem("b", 1, { day: TOMORROW }),
      ])
      .loaded("keys", new Map())
      .loaded("schedules", [])
      .loaded("timeOff", [
        {
          source: "everhour",
          sourceId: "1",
          startDay: TOMORROW,
          endDay: TOMORROW,
          portion: "full",
          minutes: null,
          weekends: "skip",
          kind: "Vacation",
          note: null,
        },
      ])
      .loaded("balance", {
        start: null,
        corrections: [],
        checkedDays: [],
        worked: [],
        everhour: false,
        everhourTimeOff: false,
        everhourRuns: [],
      }),
  );

test("scene: each day shows its tasks, what is planned against its hours, and its time off", () =>
  run(
    Effect.gen(function* () {
      const s = yield* week();
      s.expect(Locator.inside(day("Today"), Locator.text("Task a")))
        .toExist()
        .expect(Locator.inside(day("Today"), Locator.text("1h / 8h")))
        .toExist()
        .expect(Locator.inside(day("Tomorrow"), Locator.text("Task b")))
        .toExist()
        .expect(Locator.inside(day("Tomorrow"), Locator.text("Day off", { exact: true })))
        .toExist()
        .expect(Locator.inside(day("Tomorrow"), Locator.text("Vacation")))
        .toExist()
        .expect(Locator.inside(day("Wed, Nov 4"), Locator.text("8h", { exact: true })))
        .toExist()
        .expect(Locator.inside(day("Sat, Nov 7"), Locator.text("No hours")))
        .toExist();
    }),
  ));

test("scene: a card dropped on another day is rescheduled to the day it lands on, after the card above", () =>
  run(
    Effect.gen(function* () {
      const s = yield* week();
      s.drop(Locator.text("Task b"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: DAY }, y: 30, height: 40 }).expectExact(
        RunCommand,
      );
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "Reschedule", taskId: "a", from: DAY, to: TOMORROW, placement: { afterTaskId: "b" } },
      });
      s.resolve(RunCommand, undefined);

      // From the backlog drawer, dropped on a day's free space: planned there.
      s.drop(day("Wed, Nov 4"), { data: { [TASK_TYPE]: "new" } }).expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "Plan", taskId: "new", day: WEDNESDAY, placement: { afterTaskId: null } },
      });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("scene: each day has the hours of the schedule version in force on it", () =>
  run(
    Effect.gen(function* () {
      const fiveDays = ["mon", "tue", "wed", "thu", "fri"] as const;
      const s = yield* week();
      // 42 hours over five days, and from Monday 9 November 36 hours over four.
      s.loaded("schedules", [
        evenSchedule({ effectiveFrom: "1970-01-01", weeklyMinutes: 42 * 60, workdays: fiveDays, breakMinutes: 0 }),
        evenSchedule({
          effectiveFrom: "2026-11-09",
          weeklyMinutes: 36 * 60,
          workdays: ["mon", "tue", "wed", "thu"],
          breakMinutes: 0,
        }),
      ]);
      const hours = s.all(HtmlLocator.role("region")).map((region) => [
        Locator.textOf(Locator.get(region, Locator.tag("h2"))),
        // The day's hours are the first thing named by a title in it.
        Locator.all(region, Locator.attr("title")).map(Locator.textOf)[0],
      ]);
      expect(hours).toEqual([
        ["Today", "1h / 8h 24m"],
        ["Tomorrow", "Day off"],
        ["Wed, Nov 4", "8h 24m"],
        ["Thu, Nov 5", "8h 24m"],
        ["Fri, Nov 6", "8h 24m"],
        ["Sat, Nov 7", "No hours"],
        ["Sun, Nov 8", "No hours"],
        ["Mon, Nov 9", "9h"],
        ["Tue, Nov 10", "9h"],
        ["Wed, Nov 11", "9h"],
      ]);
    }),
  ));
