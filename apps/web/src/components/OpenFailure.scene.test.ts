import { test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { OpenFailureKind } from "@/lib/openFailure";
import { ReloadPage } from "../app/reload";
import { OpenFailure, OpenFailureMessage, ReadNewestBackup, ShowDataFolder, UpdateWithoutCopy } from "./OpenFailure";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const retry = HtmlLocator.role("button", { name: "Retry" });
const showFolder = HtmlLocator.role("button", { name: "Show data folder" });

/** What the desktop app says for each failure: why, and what the user can do. */
const DESKTOP_TEXTS: ReadonlyArray<readonly [OpenFailureKind, string]> = [
  ["storage", "Linday could not open its storage. Quit Linday and open it again; if that does not help, restart the Mac."],
  [
    "migration",
    "Linday could not update your data for this version. Nothing was changed: a failed update is undone, and your backups are in the backups folder of the data folder. Install the version you used before, and report the problem.",
  ],
  [
    "backup",
    "Before it updates your data for this version, Linday saves a copy of it. That failed, so nothing was updated. Make sure the disk has free space, then retry.",
  ],
  [
    "corrupt",
    "Your data file is damaged and cannot be read. Keep the data folder as it is and report the problem; your automatic backups are in its backups folder.",
  ],
  ["unknown", "Something went wrong while opening your data. Retry; if it keeps failing, quit Linday and open it again."],
];

test("scene: each failure to open says why and what to do, with the cause, Retry and the data folder in the desktop app", () =>
  run(
    Effect.gen(function* () {
      for (const [kind, text] of DESKTOP_TEXTS) {
        const s = yield* HtmlScene.make(OpenFailure, { kind, reason: "SqlError: Failed to execute statement", inDesktop: true });
        if (kind === "backup")
          s.expectExact(ReadNewestBackup).resolve(ReadNewestBackup, OpenFailureMessage.CompletedReadBackups({ newestDay: null }));
        s.expect(Locator.text("Your data could not be loaded.")).toExist();
        s.expect(Locator.text(text)).toExist();
        s.expect(Locator.text("SqlError: Failed to execute statement")).toExist();
        s.click(retry).expectExact(ReloadPage).resolve(ReloadPage, Component.noop);
        s.click(showFolder).expectExact(ShowDataFolder).resolve(ShowDataFolder, Component.noop);
      }
    }),
  ));

test("scene: data from a newer version offers no Retry; data open elsewhere offers no folder; a browser has no folder", () =>
  run(
    Effect.gen(function* () {
      const newer = yield* HtmlScene.make(OpenFailure, { kind: "newer", reason: "DatabaseNewer", inDesktop: true });
      newer
        .expect(
          Locator.text(
            "This data was written by a newer version of Linday. Install that version or newer to open it. Nothing was changed.",
          ),
        )
        .toExist();
      newer.expect(retry).toBeAbsent();
      newer.expect(showFolder).toExist();

      const elsewhere = yield* HtmlScene.make(OpenFailure, { kind: "elsewhere", reason: "", inDesktop: true });
      elsewhere
        .expect(Locator.text("Linday may already be open in another window or another copy of the app. Close it, then retry."))
        .toExist();
      elsewhere.expect(showFolder).toBeAbsent();

      const browser = yield* HtmlScene.make(OpenFailure, { kind: "corrupt", reason: "", inDesktop: false });
      browser
        .expect(
          Locator.text(
            "Linday's data in this browser is damaged and cannot be read. Keep this site's data as it is and report the problem.",
          ),
        )
        .toExist();
      browser.expect(showFolder).toBeAbsent();
      browser.expect(retry).toExist();
    }),
  ));

const withoutCopy = HtmlLocator.role("button", { name: "Update without a copy" });
const confirmWord = HtmlLocator.label("Type update to confirm");
const cancel = HtmlLocator.role("button", { name: "Cancel" });
const RISK = "Linday will update your data without saving a copy first. If the update fails, there is no copy from before it.";

test("scene: only a copy that could not be saved offers to update without one; newer, damaged or failed updates do not", () =>
  run(
    Effect.gen(function* () {
      for (const kind of ["elsewhere", "storage", "newer", "migration", "corrupt", "unknown"] as const) {
        for (const inDesktop of [true, false]) {
          const s = yield* HtmlScene.make(OpenFailure, { kind, reason: "", inDesktop });
          s.expectNone();
          s.expect(withoutCopy).toBeAbsent();
        }
      }
      const browser = yield* HtmlScene.make(OpenFailure, { kind: "backup", reason: "", inDesktop: false });
      browser.expectNone();
      browser.expect(withoutCopy).toExist();
    }),
  ));

test("scene: updating without a copy waits for the typed word, says what is at risk, and can be cancelled", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OpenFailure, { kind: "backup", reason: "BackupFailed: disk full", inDesktop: true });
      s.expectExact(ReadNewestBackup).resolve(ReadNewestBackup, OpenFailureMessage.CompletedReadBackups({ newestDay: null }));
      s.expect(confirmWord).toBeAbsent();
      s.click(withoutCopy).expectNone();
      s.expect(Locator.text(`${RISK} Type update to confirm.`)).toExist();

      // Not yet, a wrong case, a longer word: the button stays disabled.
      s.expect(withoutCopy).toBeDisabled();
      for (const wrong of ["upd", "Update", "update now"]) {
        s.type(confirmWord, wrong).expectNone();
        s.expect(withoutCopy).toBeDisabled();
      }

      // Cancel forgets the word: asking again starts empty.
      s.click(cancel).expect(confirmWord).toBeAbsent();
      s.click(withoutCopy).expect(withoutCopy).toBeDisabled();

      s.type(confirmWord, "update").expect(withoutCopy).toBeDisabled(false);
      s.click(withoutCopy).expectExact(UpdateWithoutCopy).resolve(UpdateWithoutCopy, Component.noop);
    }),
  ));

test("scene: the newest daily backup is named as the fallback only when there is one", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OpenFailure, { kind: "backup", reason: "", inDesktop: true });
      s.resolve(ReadNewestBackup, OpenFailureMessage.CompletedReadBackups({ newestDay: "2026-11-30" }));
      s.click(withoutCopy);
      s.expect(
        Locator.text(
          "Linday will update your data without saving a copy first. If the update fails, there is no copy from before it; your newest daily backup, from Mon, Nov 30, 2026, is in the backups folder. Type update to confirm.",
        ),
      ).toExist();
    }),
  ));

test("scene: an update without a copy that cannot start says so and stays on the screen", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OpenFailure, { kind: "backup", reason: "", inDesktop: false });
      s.click(withoutCopy).type(confirmWord, "update").click(withoutCopy).expectExact(UpdateWithoutCopy);
      s.resolve(
        UpdateWithoutCopy,
        OpenFailureMessage.FailedUpdateWithoutCopy({ message: "The update without a copy could not be started." }),
      );
      s.expect(Locator.text("The update without a copy could not be started.")).toExist();
      s.expect(withoutCopy).toBeDisabled(false);
    }),
  ));
