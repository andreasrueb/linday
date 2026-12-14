import { expect, test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { RunCommand } from "../io/tasks";
import { BalanceStartFormEvents, BalanceStartFormNoDeps } from "./BalanceStartForm";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** A Monday. No schedule is saved, so the default of 40 hours over five days applies. */
const MONDAY = "2026-11-02";
/** No start yet, and linday knows no time. */
const form = () =>
  HtmlScene.make(BalanceStartFormNoDeps, {
    data: {
      start: null,
      corrections: [],
      checkedDays: [],
      worked: [],
      everhour: false,
      everhourTimeOff: false,
      everhourRuns: [],
    },
    today: MONDAY,
    versions: [],
    timeOff: [],
    cancellable: false,
  });

const firstDay = HtmlLocator.label("First day");
const save = HtmlLocator.role("button", { name: "Start balance" });
const alert = HtmlLocator.role("alert");

// A date input reports its value as "" or as a whole date such as "0002-10-26" while the year is typed,
// so typing these values here is what the browser sends.
test("scene: a first day that is empty or has a year still being typed counts nothing and is not saved", () =>
  run(
    Effect.gen(function* () {
      const s = yield* form();
      s.type(firstDay, "")
        .click(save)
        .expect(alert)
        .toHaveText("Enter the first day as a full date.")
        // Year 2 would count every working day since then as short.
        .type(firstDay, "0002-10-26")
        .expect(alert)
        .toBeAbsent()
        .click(save)
        .expect(alert)
        .toHaveText("Enter the first day as a full date.");
    }),
  ));

test("scene: a first day before linday knows any time warns, and starting fresh today saves today", () =>
  run(
    Effect.gen(function* () {
      const s = yield* form();
      s.type(firstDay, "2026-10-26")
        .expect(alert)
        .toHaveText("Linday knows no time of yours yet. The 5 working days before would count as −40h short.")
        .click(HtmlLocator.role("radio", { name: /^Start fresh today/ }))
        .expect(alert)
        .toBeAbsent()
        .click(save)
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "SetBalanceStart", start: { firstDay: MONDAY, openingMinutes: 0, note: null } },
      });
      s.resolve(RunCommand, undefined).emitted(BalanceStartFormEvents.Saved());
    }),
  ));
