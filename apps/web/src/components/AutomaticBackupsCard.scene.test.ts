import { test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { BackupFailed } from "@/data/backups";
import { ReadBackupStatus, ShowBackupsFolder } from "../io/backups";
import { AutomaticBackupsCardNoDeps } from "./AutomaticBackupsCard";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const showFolder = HtmlLocator.role("button", { name: "Show Backups Folder" });
const writtenMs = DateTime.toEpochMillis(
  DateTime.makeZonedUnsafe("2026-12-01T09:30", { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true }),
);

test("scene: the desktop app shows when the last automatic backup was written, and reveals the folder", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AutomaticBackupsCardNoDeps, {});
      s.expectExact(ReadBackupStatus).resolve(ReadBackupStatus, { days: ["2026-12-01"], lastWrittenAtMs: writtenMs });
      s.expect(HtmlLocator.role("status")).toHaveText("Last automatic backup: Dec 1, 2026 at 9:30 AM");
      s.click(showFolder)
        .expectExact(ShowBackupsFolder)
        .fail(ShowBackupsFolder, new BackupFailed({ message: "Could not show the folder: gone" }));
      s.expect(HtmlLocator.role("alert")).toHaveText("Could not show the folder: gone");
      s.click(showFolder).expectExact(ShowBackupsFolder).resolve(ShowBackupsFolder, Component.noop);
      s.expect(HtmlLocator.role("alert")).toBeAbsent();
    }),
  ));

test("scene: before the first automatic backup the desktop app says there is none yet", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AutomaticBackupsCardNoDeps, {});
      s.resolve(ReadBackupStatus, { days: [], lastWrittenAtMs: null });
      s.expect(HtmlLocator.role("status")).toHaveText("No automatic backup yet.");
    }),
  ));

test("scene: the browser build says automatic backups exist only in the desktop app, with no folder", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AutomaticBackupsCardNoDeps, {});
      s.resolve(ReadBackupStatus, null);
      s.expect(Locator.text("Automatic backups are made only in the desktop app. Here, export your data above.")).toExist();
      s.expect(showFolder).toBeAbsent();
    }),
  ));
