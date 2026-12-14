import { expect, test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import { OWN_TIME_OFF, type TimeOff } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { RunCommand } from "../io/tasks";
import { TimeOffCardNoDeps } from "./TimeOffCard";
import { TimeOffForm, TimeOffFormEvents } from "./TimeOffForm";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const TODAY = "2026-12-01";
const holiday: TimeOff = {
  source: OWN_TIME_OFF,
  sourceId: "t1",
  startDay: "2026-11-02",
  endDay: "2026-11-02",
  portion: "full",
  minutes: null,
  weekends: "include",
  kind: "Public holiday",
  note: null,
};

const add = HtmlLocator.role("button", { name: "Add time off" });

test("scene: without Everhour, Add time off opens a new entry's form, which closes when done", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [], everhourTimeOff: false })
        .expect(Locator.text("Days already over can be entered too.", { exact: false }))
        .toExist()
        .click(add)
        .expect(add)
        .toBeAbsent()
        // Throws unless the form for a new entry is there.
        .childEmit(TimeOffForm, "new", TimeOffFormEvents.Done())
        .expect(add)
        .toExist();
    }),
  ));

test("scene: a saved entry is listed with its days and amount, opens in its own form, and is deleted by id", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [holiday], everhourTimeOff: false })
        .expect(HtmlLocator.role("list", { name: "Entered time off" }))
        .toHaveText("Mon, Nov 2, 2026Public holidayFull dayEditDelete")
        .expect(Locator.text("count in addition", { exact: false }))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Edit Public holiday on Mon, Nov 2, 2026" }))
        .childEmit(TimeOffForm, "t1", TimeOffFormEvents.Done())
        .click(HtmlLocator.role("button", { name: "Delete Public holiday on Mon, Nov 2, 2026" }))
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "DeleteTimeOff", id: "t1" } });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("scene: with Everhour connected the form is not offered; an earlier entry is listed to delete, counted beside Everhour's", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [holiday], everhourTimeOff: true })
        .expect(Locator.text("Time off comes from Everhour", { exact: false }))
        .toExist()
        .expect(Locator.text("count in addition to Everhour's time off", { exact: false }))
        .toExist()
        .expect(add)
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Edit Public holiday on Mon, Nov 2, 2026" }))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Delete Public holiday on Mon, Nov 2, 2026" }))
        .expectExact(RunCommand)
        .resolve(RunCommand, undefined);
    }),
  ));

test("scene: with Everhour connected and nothing entered here, the card only says where time off comes from", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [], everhourTimeOff: true })
        .expect(Locator.text("Time off comes from Everhour", { exact: false }))
        .toExist()
        .expect(Locator.text("count in addition", { exact: false }))
        .toBeAbsent()
        .expect(HtmlLocator.label("Time off"))
        .toExist()
        .expect(add)
        .toBeAbsent();
    }),
  ));

test("scene: with Everhour connected but not letting the account read time off, time off is entered here as without Everhour", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [holiday], everhourTimeOff: false })
        .expect(Locator.text("Time off comes from Everhour", { exact: false }))
        .toBeAbsent()
        .expect(Locator.text("count in addition", { exact: false }))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Edit Public holiday on Mon, Nov 2, 2026" }))
        .childEmit(TimeOffForm, "t1", TimeOffFormEvents.Done())
        .click(add)
        .childEmit(TimeOffForm, "new", TimeOffFormEvents.Done());
    }),
  ));

test("scene: once Everhour lets the account read time off again, entries made here meanwhile stay listed and can be deleted", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffCardNoDeps, { today: TODAY });
      s.loaded("timeOff", { entries: [holiday], everhourTimeOff: false })
        .expect(add)
        .toExist()
        .loaded("timeOff", { entries: [holiday], everhourTimeOff: true })
        .expect(add)
        .toBeAbsent()
        .expect(HtmlLocator.role("list", { name: "Entered time off" }))
        .toHaveText("Mon, Nov 2, 2026Public holidayFull dayDelete")
        .expect(Locator.text("count in addition to Everhour's time off", { exact: false }))
        .toExist()
        .click(HtmlLocator.role("button", { name: "Delete Public holiday on Mon, Nov 2, 2026" }))
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "DeleteTimeOff", id: "t1" } });
      s.resolve(RunCommand, undefined);
    }),
  ));
