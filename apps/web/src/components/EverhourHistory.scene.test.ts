import { expect, test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { EverhourImport } from "@/integrations/everhour/model";
import { UndoEverhourImport } from "../io/everhour";
import { EverhourHistoryNoDeps } from "./EverhourHistory";
import { EverhourImportDialog, EverhourImportDialogEvents } from "./EverhourImportDialog";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const done: EverhourImport = {
  id: "i1",
  fromDay: "2026-08-03",
  toDay: "2026-10-29",
  startedAtMs: 0,
  finishedAtMs: 1,
  state: "done",
  monthsTotal: 3,
  monthsDone: 3,
  days: 40,
  entries: 121,
  seconds: 300 * 3600 + 30 * 60,
  tasksMade: 2,
};
const stopped: EverhourImport = {
  ...done,
  id: "i2",
  fromDay: "2026-05-01",
  toDay: "2026-07-31",
  state: "cancelled",
  monthsDone: 1,
  days: 1,
  entries: 1,
  seconds: 3600,
  tasksMade: 0,
};

const imports = HtmlLocator.role("list", { name: "Imports" });

test("scene: each import says its days, its time and how far it got; Undo says what it removes before it runs", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EverhourHistoryNoDeps, {});
      s.loaded("imports", { lastDay: "2026-10-29", imports: [done, stopped] })
        .expect(imports)
        .toHaveText(
          "Mon, Aug 3, 2026 to Thu, Oct 29, 2026 · 40 days, 300h 30mUndo" +
            "Fri, May 1, 2026 to Fri, Jul 31, 2026 · 1 day, 1h · 1 of 3 monthsUndo",
        )
        .click(HtmlLocator.role("button", { name: "Undo the import Mon, Aug 3, 2026 to Thu, Oct 29, 2026 · 40 days, 300h 30m" }))
        .expect(
          Locator.text(
            "Undo removes the 121 entries (300h 30m) this import added on 40 days, and the 2 booked tasks it made, unless you have used them since. Nothing changes in Everhour.",
          ),
        )
        .toExist()
        .click(HtmlLocator.role("button", { name: "Undo import" }))
        .expectExact(UndoEverhourImport);
      const args = s.pending[0]?.command.args;
      s.resolve(UndoEverhourImport, Component.noop)
        .expect(HtmlLocator.role("button", { name: "Undo import" }))
        .toBeAbsent();
      expect(args).toEqual({ importId: "i1" });
    }),
  ));

test("scene: Keep it leaves the import, and Import history opens the dialog up to the last day until it asks to close", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EverhourHistoryNoDeps, {});
      s.loaded("imports", { lastDay: "2026-10-29", imports: [stopped] })
        .click(
          HtmlLocator.role("button", {
            name: "Undo the import Fri, May 1, 2026 to Fri, Jul 31, 2026 · 1 day, 1h · 1 of 3 months",
          }),
        )
        .expect(Locator.text("Undo removes the 1 entry (1h) this import added on 1 day. Nothing changes in Everhour."))
        .toExist()
        .click(HtmlLocator.role("button", { name: "Keep it" }))
        .expect(HtmlLocator.role("button", { name: "Undo import" }))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Import history..." }))
        // Throws unless the dialog is open.
        .childEmit(EverhourImportDialog, EverhourImportDialogEvents.RequestedClose());
      // Closed: a second close finds no dialog.
      const closed = (() => {
        try {
          s.childEmit(EverhourImportDialog, EverhourImportDialogEvents.RequestedClose());
          return false;
        } catch {
          return true;
        }
      })();
      expect(closed).toBe(true);
    }),
  ));
