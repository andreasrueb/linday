import { test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { ImportPreview } from "@/integrations/everhour/model";
import { PreviewEverhourImport } from "../io/everhour";
import { EverhourImportDialogNoDeps } from "./EverhourImportDialog";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const preview: ImportPreview = {
  from: "2026-01-01",
  to: "2026-10-29",
  days: 2,
  seconds: 3 * 3600 + 1800,
  entries: 3,
  newTasks: 1,
  skippedDays: [{ day: "2026-10-07", seconds: 900, reason: "skippedTasks" }],
  withoutTaskSeconds: 1500,
  tasks: [
    {
      everhourTaskId: "ev:1",
      everhourTaskName: "Dark mode toggle [WEB-241]",
      match: "key",
      seconds: 3 * 3600,
      taskTitle: "Dark mode",
    },
    { everhourTaskId: "ev:2", everhourTaskName: "Internal", match: "new", seconds: 1800, taskTitle: null },
    { everhourTaskId: "ev:3", everhourTaskName: "Standup [OPS-7]", match: "ambiguous", seconds: 900, taskTitle: null },
  ],
};

test("scene: the preview says what comes in, where each Everhour task's time goes, and what stays out", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EverhourImportDialogNoDeps, { lastDay: "2026-10-29" });
      s.expect(HtmlLocator.role("button", { name: "Import" }))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Preview" }))
        .expectExact(PreviewEverhourImport)
        .resolve(PreviewEverhourImport, preview)
        .expect(Locator.text("2 days, 3h 30m in 3 entries, up to 1 new booked task."))
        .toExist()
        .expect(HtmlLocator.role("list", { name: "Everhour tasks" }))
        .toHaveText(
          "Dark mode toggle [WEB-241]3hTo Dark mode, by its key" +
            "Internal30mTo a new booked task" +
            "Standup [OPS-7]15mSkipped: several tasks book to it",
        )
        .expect(HtmlLocator.role("list", { name: "Days left as they are" }))
        .toHaveText("Wed, Oct 7, 2026, 15m: only time on skipped tasks or none")
        .expect(Locator.text("25m in Everhour has no task and stays out."))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Import" }))
        .toExist();
    }),
  ));
