import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import { CommandRejected, evenSchedule } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { RunCommands } from "../io/tasks";
import { WorkScheduleCardNoDeps } from "./WorkScheduleCard";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** A Tuesday. */
const TODAY = "2026-11-24";
const FIVE_DAYS = ["mon", "tue", "wed", "thu", "fri"] as const;
const fortyTwo = evenSchedule({ effectiveFrom: "1970-01-01", weeklyMinutes: 42 * 60, workdays: FIVE_DAYS, breakMinutes: 45 });

const versions = HtmlLocator.role("list", { name: "Schedule versions" });
const form = HtmlLocator.role("form", { name: "Work schedule" });
const inForm = (locator: Locator.Locator) => Locator.inside(form, locator);
const field = (name: string) => inForm(HtmlLocator.label(name));
const save = inForm(HtmlLocator.role("button", { name: "Save schedule" }));

const card = () => HtmlScene.make(WorkScheduleCardNoDeps, { today: TODAY });
type Card = Effect.Success<ReturnType<typeof card>>;

/** Each version as listed: its start, what it says and whether it is in force now. */
const rows = (s: Card) =>
  s
    .all(Locator.inside(versions, HtmlLocator.role("listitem")))
    .map((row) => Locator.all(row, Locator.tag("span")).map(Locator.textOf));

test("scene: hours that cannot be are refused without a write, and the first schedule is saved from the start", () =>
  run(
    Effect.gen(function* () {
      const s = yield* card();
      // Nothing saved: the default shows as the version from the start.
      s.loaded("schedules", []);
      expect(rows(s)).toEqual([["From the start", "40h a week · Mon to Fri, 8h a day"]]);

      s.click(HtmlLocator.role("button", { name: "Edit" }))
        .type(field("Hours a week"), "many")
        .click(save)
        .expect(inForm(HtmlLocator.role("alert")))
        .toHaveText("Type the hours a week, e.g. 42 or 42:30.");
      expect(s.pending).toEqual([]);

      s.type(field("Hours a week"), "42").type(field("Usual break a day"), "45m").click(save).expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({ commands: [{ _tag: "SetWorkSchedule", schedule: fortyTwo }] });
      s.resolve(RunCommands, undefined).expect(form).toBeAbsent();
    }),
  ));

test("scene: a change from a day on starts next Monday and is listed after the version in force", () =>
  run(
    Effect.gen(function* () {
      const fromMonday = evenSchedule({
        effectiveFrom: "2026-11-30",
        weeklyMinutes: 36 * 60,
        workdays: ["mon", "tue", "wed", "thu"],
        breakMinutes: 45,
      });
      const s = yield* card();
      s.loaded("schedules", [fortyTwo])
        .click(HtmlLocator.role("button", { name: "Change from a day on" }))
        .expect(field("Starts on"))
        .toHaveValue("2026-11-30")
        .type(field("Hours a week"), "36")
        .click(inForm(HtmlLocator.role("button", { name: "Fri" })))
        .click(save)
        .expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({ commands: [{ _tag: "SetWorkSchedule", schedule: fromMonday }] });
      s.resolve(RunCommands, undefined).expect(form).toBeAbsent();

      s.loaded("schedules", [fortyTwo, fromMonday]);
      expect(rows(s)).toEqual([
        ["From the start", "42h a week · Mon to Fri, 8h 24m a day · 45m break", "Now"],
        ["From Mon, Nov 30, 2026", "36h a week · Mon to Thu, 9h a day · 45m break"],
      ]);
    }),
  ));

test("scene: a workload typed into the version in force starts today, and deleting what the past follows asks first", () =>
  run(
    Effect.gen(function* () {
      const eightyFromToday = evenSchedule({
        effectiveFrom: TODAY,
        weeklyMinutes: 2016,
        workdays: FIVE_DAYS,
        breakMinutes: 45,
        fullTimeMinutes: 2520,
      });
      const confirm = Locator.inside(versions, HtmlLocator.role("alertdialog", { name: "Delete this version?" }));
      const deleteFromStart = HtmlLocator.role("button", { name: "Delete the version from the start" });
      const s = yield* card();
      s.loaded("schedules", [fortyTwo])
        .click(HtmlLocator.role("button", { name: "Edit" }))
        .expect(inForm(Locator.text("Today", { exact: true })))
        .toExist()
        .type(field("Workload %"), "80")
        .expect(field("Hours a week"))
        .toHaveValue("33h 36m")
        .expect(field("Of a full-time week"))
        .toHaveValue("42h")
        .expect(inForm(Locator.text("The change starts today; earlier days keep their target.")))
        .toExist()
        .click(save)
        .expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({ commands: [{ _tag: "SetWorkSchedule", schedule: eightyFromToday }] });
      s.resolve(RunCommands, undefined).loaded("schedules", [fortyTwo, eightyFromToday]);

      // Keeping it writes nothing.
      s.click(deleteFromStart)
        .expect(Locator.inside(confirm, Locator.tag("p")))
        .toHaveText(
          "Deleting this changes past days: every day up to Mon, Nov 23, 2026 would follow 33h 36m a week (80% of 42h) · Mon to Fri, about 6h 43m a day · 45m break.",
        );
      expect(s.pending).toEqual([]);
      s.click(Locator.inside(confirm, HtmlLocator.role("button", { name: "Keep" })))
        .expect(confirm)
        .toBeAbsent();
      expect(s.pending).toEqual([]);

      s.click(deleteFromStart)
        .click(Locator.inside(confirm, HtmlLocator.role("button", { name: "Delete version" })))
        .expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({
        commands: [{ _tag: "DeleteWorkSchedule", effectiveFrom: "1970-01-01" }],
      });
      s.resolve(RunCommands, undefined);
    }),
  ));

const fromMonday = evenSchedule({
  effectiveFrom: "2026-11-30",
  weeklyMinutes: 36 * 60,
  workdays: ["mon", "tue", "wed", "thu"],
  breakMinutes: 45,
});

test("scene: deleting a version while the form is open keeps the draft, and a refused delete says so at the version", () =>
  run(
    Effect.gen(function* () {
      const deleteFromMonday = HtmlLocator.role("button", { name: "Delete the version from 2026-11-30" });
      const s = yield* card();
      s.loaded("schedules", [fortyTwo, fromMonday])
        .click(HtmlLocator.role("button", { name: "Change from a day on" }))
        .type(field("Hours a week"), "30")
        // Its days are all ahead, so it goes without asking.
        .click(deleteFromMonday)
        .expectExact(RunCommands)
        .fail(RunCommands, new CommandRejected({ reason: { _tag: "InvalidInput", message: "no" } }))
        .expect(Locator.inside(versions, HtmlLocator.role("alert")))
        .toHaveText("The version could not be deleted.")
        .expect(inForm(HtmlLocator.role("alert")))
        .toBeAbsent()
        .expect(field("Hours a week"))
        .toHaveValue("30");

      s.click(deleteFromMonday).resolve(RunCommands, undefined).loaded("schedules", [fortyTwo]);
      s.expect(HtmlLocator.role("alert")).toBeAbsent().expect(field("Hours a week")).toHaveValue("30");
    }),
  ));

test("scene: a second submit while the schedule saves sends nothing", () =>
  run(
    Effect.gen(function* () {
      const s = yield* card();
      s.loaded("schedules", [fortyTwo])
        .click(HtmlLocator.role("button", { name: "Change from a day on" }))
        .type(field("Hours a week"), "30")
        .click(save)
        .expectExact(RunCommands)
        .keepPending(RunCommands)
        .expect(save)
        .toBeDisabled()
        // Enter in a field submits the form without its button.
        .submit(field("Hours a week"))
        .expectExact(RunCommands)
        .resolve(RunCommands, undefined)
        .expect(form)
        .toBeAbsent();
    }),
  ));
