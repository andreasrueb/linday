import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import { OWN_TIME_OFF } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { SaveTimeOff } from "../io/schedule";
import { TimeOffFormEvents, TimeOffFormNoDeps } from "./TimeOffForm";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const save = HtmlLocator.role("button", { name: "Save" });
const lastDay = HtmlLocator.label("Last day");

test("scene: a new entry opens on its day; the last day follows the first until it is changed, and hours are typed", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffFormNoDeps, { entry: null, day: "2026-11-02" });
      s.expect(HtmlLocator.label("First day"))
        .toHaveValue("2026-11-02")
        .expect(lastDay)
        .toHaveValue("2026-11-02")
        .type(HtmlLocator.label("First day"), "2026-12-21")
        .expect(lastDay)
        .toHaveValue("2026-12-21")
        .type(lastDay, "2026-12-23")
        .type(HtmlLocator.label("First day"), "2026-12-22")
        .expect(lastDay)
        .toHaveValue("2026-12-23")
        .click(HtmlLocator.role("button", { name: "Hours" }))
        .type(HtmlLocator.label("Hours off each day"), "2:30")
        .type(HtmlLocator.label("Name"), "Doctor")
        .click(save)
        .expectExact(SaveTimeOff);
      expect(s.pending[0]?.command.args).toEqual({
        startDay: "2026-12-22",
        endDay: "2026-12-23",
        portion: "hours",
        minutes: 150,
        kind: "Doctor",
      });
      s.resolve(SaveTimeOff, undefined).emitted(TimeOffFormEvents.Done());
    }),
  ));

test("scene: a saved entry is changed under its id; a second submit while it saves sends nothing", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffFormNoDeps, {
        entry: {
          source: OWN_TIME_OFF,
          sourceId: "t1",
          startDay: "2026-11-02",
          endDay: "2026-11-02",
          portion: "full",
          minutes: null,
          weekends: "include",
          kind: "Public holiday",
          note: null,
        },
        day: "2026-12-01",
      });
      s.click(HtmlLocator.role("button", { name: "Half day" }))
        .click(save)
        .expectExact(SaveTimeOff);
      expect(s.pending[0]?.command.args).toEqual({
        id: "t1",
        startDay: "2026-11-02",
        endDay: "2026-11-02",
        portion: "half",
        minutes: null,
        kind: "Public holiday",
      });
      s.keepPending(SaveTimeOff)
        .expect(save)
        .toBeDisabled()
        .submit(HtmlLocator.label("Name"))
        .expectExact(SaveTimeOff)
        .resolve(SaveTimeOff, undefined)
        .emitted(TimeOffFormEvents.Done());
    }),
  ));

test("scene: what is typed wrong says what to fix and saves nothing", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimeOffFormNoDeps, { entry: null, day: "2026-11-02" });
      s.type(lastDay, "2026-11-01")
        .click(save)
        .expect(HtmlLocator.role("alert"))
        .toHaveText("The last day is before the first.")
        .expectExact();
    }),
  ));
