import { expect, test } from "bun:test";
import type { ImportResult, Snapshot } from "@/data/Admin";
import { SnapshotInvalid } from "@/data/errors";
import { canApply, IMPORT_IDLE, importFailure, importUpdate, type ImportEvent, type ImportStep } from "./importSteps";

// The steps only carry these along; their content does not matter here.
const snapshot = { version: 1, exportedAtMs: 1 } as unknown as Snapshot;
const preview = { dryRun: true, deletedCounts: { tasks: 3 }, insertedCounts: { tasks: 5 } } as unknown as ImportResult;
const imported = { ...preview, dryRun: false };
const issues = ["tasks[0].title: expected a string", "time entries overlap on 2026-11-02"];

const after = (events: ReadonlyArray<ImportEvent>, from: ImportStep = IMPORT_IDLE) => events.reduce(importUpdate, from);
const selected = after([{ _tag: "FileRead", fileName: "linday-backup.json", snapshot }]);

test("a backup is read, previewed, confirmed with the exact word and imported", () => {
  const confirming = after([{ _tag: "Previewed", result: preview }, { _tag: "ConfirmStarted" }], selected);
  expect(confirming).toEqual({ step: "confirming", result: preview, snapshot, confirmText: "" });

  // Anything but REPLACE, even in another case, keeps Confirm disabled and does not import.
  const lower = importUpdate(confirming, { _tag: "ConfirmTyped", text: "replace" });
  expect(canApply(lower)).toBe(false);
  expect(importUpdate(lower, { _tag: "Applied" })).toEqual(lower);

  const typed = importUpdate(confirming, { _tag: "ConfirmTyped", text: "REPLACE" });
  expect(canApply(typed)).toBe(true);
  expect(after([{ _tag: "Applied" }, { _tag: "Imported", result: imported }], typed)).toEqual({ step: "done", result: imported });
});

test("a preview that finishes after Cancel, done or failed, does not bring the import back", () => {
  const cancelled = importUpdate(selected, { _tag: "Reset" });
  expect(importUpdate(cancelled, { _tag: "Previewed", result: preview })).toEqual(IMPORT_IDLE);
  expect(importUpdate(cancelled, importFailure(new SnapshotInvalid({ issues }), "preview"))).toEqual(IMPORT_IDLE);
  expect(importUpdate(cancelled, importFailure(new Error("The database is closed"), "preview"))).toEqual(IMPORT_IDLE);
});

test("an invalid backup lists every problem when read or previewed; other failures show their message or a fallback", () => {
  const invalid = new SnapshotInvalid({ issues });
  expect(importUpdate(IMPORT_IDLE, importFailure(invalid, "read"))).toEqual({ step: "validation_errors", errors: issues });
  expect(importUpdate(selected, importFailure(invalid, "preview"))).toEqual({ step: "validation_errors", errors: issues });

  expect(importUpdate(IMPORT_IDLE, importFailure("not an error", "read"))).toEqual({
    step: "error",
    message: "Failed to read file",
  });
  expect(importUpdate(selected, importFailure(new Error(""), "preview"))).toEqual({ step: "error", message: "Preview failed" });
  const importing: ImportStep = { step: "importing" };
  expect(importUpdate(importing, importFailure(new Error("The disk is full"), "import"))).toEqual({
    step: "error",
    message: "The disk is full",
  });
});
