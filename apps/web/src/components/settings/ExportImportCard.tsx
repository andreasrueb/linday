import { useCallback, useRef, useState } from "react";
import {
  Download,
  Upload,
  FileJson,
  AlertTriangle,
  Check,
} from "lucide-react";
import { useAtomSet } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { exportJsonFn, importSnapshotFn, parseSnapshotFn } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import type { ImportResult, Snapshot } from "@/data/Admin";
import type { TableName } from "@/data/schema";

type ImportState =
  | { step: "idle" }
  | { step: "file_selected"; fileName: string; snapshot: Snapshot }
  | { step: "validation_errors"; errors: ReadonlyArray<string> }
  | { step: "previewing"; result: ImportResult; snapshot: Snapshot }
  | { step: "confirming"; result: ImportResult; snapshot: Snapshot }
  | { step: "importing" }
  | { step: "done"; result: ImportResult }
  | { step: "error"; message: string };

/** A rejected promise's message, falling back to `fallback`. */
function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** The problems listed by a `SnapshotInvalid` error, or `undefined` for any other error. */
const snapshotIssues = (err: unknown): ReadonlyArray<string> | undefined =>
  Option.getOrUndefined(
    Option.map(
      Schema.decodeUnknownOption(Schema.TaggedStruct("SnapshotInvalid", { issues: Schema.Array(Schema.String) }))(err),
      (error) => error.issues,
    ),
  );

/** Offer `json` to the browser as a file download. */
function downloadJson(json: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ExportImportCard() {
  const today = useToday();
  const exportJson = useAtomSet(exportJsonFn, { mode: "promise" });
  const parseSnapshot = useAtomSet(parseSnapshotFn, { mode: "promise" });
  const importSnapshot = useAtomSet(importSnapshotFn, { mode: "promise" });
  const [exportedAt, setExportedAt] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [importState, setImportState] = useState<ImportState>({ step: "idle" });
  const [confirmText, setConfirmText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExport = useCallback(async () => {
    setExportError(null);
    try {
      const { json, exportedAtMs } = await exportJson();
      downloadJson(json, `linday-backup-${today}.json`);
      setExportedAt(
        DateTime.format(
          DateTime.makeZonedUnsafe(exportedAtMs, { timeZone: DateTime.zoneMakeLocal() }),
          { timeStyle: "medium" },
        ),
      );
    } catch (err) {
      setExportedAt(null);
      setExportError(errorMessage(err, "Export failed"));
    }
  }, [exportJson, today]);

  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      try {
        const snapshot = await parseSnapshot(await file.text());
        setImportState({ step: "file_selected", fileName: file.name, snapshot });
      } catch (err) {
        // parseSnapshot fails with SnapshotInvalid, listing every problem.
        const issues = snapshotIssues(err);
        if (issues) {
          setImportState({ step: "validation_errors", errors: issues });
        } else {
          setImportState({ step: "error", message: errorMessage(err, "Failed to read file") });
        }
      }

      // Reset file input so the same file can be re-selected
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [parseSnapshot],
  );

  const handlePreview = useCallback(async () => {
    if (importState.step !== "file_selected") return;
    try {
      const result = await importSnapshot({ snapshot: importState.snapshot, dryRun: true });
      setImportState({
        step: "previewing",
        result,
        snapshot: importState.snapshot,
      });
    } catch (err) {
      // The backup breaks a rule (e.g. overlapping time): list every problem.
      const issues = snapshotIssues(err);
      setImportState(
        issues ? { step: "validation_errors", errors: issues } : { step: "error", message: errorMessage(err, "Preview failed") },
      );
    }
  }, [importState, importSnapshot]);

  const handleStartConfirm = useCallback(() => {
    if (importState.step !== "previewing") return;
    setConfirmText("");
    setImportState({
      step: "confirming",
      result: importState.result,
      snapshot: importState.snapshot,
    });
  }, [importState]);

  const handleApply = useCallback(async () => {
    if (importState.step !== "confirming") return;
    setImportState({ step: "importing" });
    try {
      const result = await importSnapshot({ snapshot: importState.snapshot, dryRun: false });
      setImportState({ step: "done", result });
    } catch (err) {
      setImportState({
        step: "error",
        message: errorMessage(err, "Import failed"),
      });
    }
  }, [importState, importSnapshot]);

  const handleReset = useCallback(() => {
    setImportState({ step: "idle" });
    setConfirmText("");
  }, []);

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">
        Export &amp; Import
      </h3>

      {/* ── Export ────────────────────────────────────────────── */}
      <div className="mt-4">
        <p className="text-[12px] font-medium text-foreground">Export Data</p>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Download a complete backup of all your data as JSON.
        </p>
        <div className="mt-3 flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            className="gap-1.5 text-[12px]"
          >
            <Download className="size-3.5" />
            Export JSON
          </Button>
          {exportedAt && (
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Check className="size-3 text-green-500" />
              Exported at {exportedAt}
            </span>
          )}
          {exportError && (
            <span role="alert" className="flex items-center gap-1 text-[11px] text-destructive">
              <AlertTriangle className="size-3" />
              {exportError}
            </span>
          )}
        </div>
      </div>

      <div className="my-5 border-t" />

      {/* ── Import ────────────────────────────────────────────── */}
      <div>
        <p className="text-[12px] font-medium text-foreground">Import Data</p>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Restore data from a previously exported JSON backup. This will replace
          all existing data.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={handleFileSelect}
        />

        <div className="mt-3">
          {/* ── idle ── */}
          {importState.step === "idle" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              className="gap-1.5 text-[12px]"
            >
              <Upload className="size-3.5" />
              Choose File
            </Button>
          )}

          {/* ── file_selected ── */}
          {importState.step === "file_selected" && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[12px] text-foreground">
                <FileJson className="size-3.5 text-blue-500" />
                {importState.fileName}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handlePreview}
                  className="text-[12px]"
                >
                  Preview Import
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="text-[12px]"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {/* ── validation_errors ── */}
          {importState.step === "validation_errors" && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-destructive">
                <AlertTriangle className="size-3.5" />
                Validation failed
              </div>
              <ul className="ml-5 list-disc text-[11px] text-destructive">
                {importState.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="w-fit text-[12px]"
              >
                Try Again
              </Button>
            </div>
          )}

          {/* ── previewing (dry-run results) ── */}
          {importState.step === "previewing" && (
            <div className="flex flex-col gap-3">
              <p className="text-[12px] font-medium text-foreground">
                Dry Run Summary
              </p>
              <div className="overflow-hidden rounded border text-[11px]">
                <table className="w-full">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-3 py-1.5 text-left font-medium">
                        Table
                      </th>
                      <th className="px-3 py-1.5 text-right font-medium">
                        Delete
                      </th>
                      <th className="px-3 py-1.5 text-right font-medium">
                        Insert
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(Object.keys(importState.result.insertedCounts) as TableName[]).map(
                      (table) => (
                        <tr key={table} className="border-b last:border-b-0">
                          <td className="px-3 py-1.5 font-mono">{table}</td>
                          <td className="px-3 py-1.5 text-right text-red-500">
                            -{importState.result.deletedCounts[table] ?? 0}
                          </td>
                          <td className="px-3 py-1.5 text-right text-green-500">
                            +{importState.result.insertedCounts[table] ?? 0}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleStartConfirm}
                  className="text-[12px]"
                >
                  Apply Import
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="text-[12px]"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {/* ── confirming (type REPLACE) ── */}
          {importState.step === "confirming" && (
            <div className="flex flex-col gap-3">
              <div className="rounded border border-destructive/30 bg-destructive/5 p-3">
                <p className="text-[12px] font-medium text-destructive">
                  This will permanently replace all data. Type REPLACE to
                  confirm.
                </p>
                <div className="mt-2 flex gap-2">
                  <Input
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="Type REPLACE"
                    className="h-8 max-w-[200px] text-[12px]"
                  />
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={confirmText !== "REPLACE"}
                    onClick={handleApply}
                    className="text-[12px]"
                  >
                    Confirm
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleReset}
                    className="text-[12px]"
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ── importing ── */}
          {importState.step === "importing" && (
            <p className="text-[12px] text-muted-foreground">Importing...</p>
          )}

          {/* ── done ── */}
          {importState.step === "done" && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-green-600">
                <Check className="size-3.5" />
                Import completed successfully
              </div>
              <p className="text-[11px] text-muted-foreground">
                Reload the page to see updated data.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.location.reload()}
                  className="text-[12px]"
                >
                  Reload Page
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="text-[12px]"
                >
                  Done
                </Button>
              </div>
            </div>
          )}

          {/* ── error ── */}
          {importState.step === "error" && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-destructive">
                <AlertTriangle className="size-3.5" />
                {importState.message}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="w-fit text-[12px]"
              >
                Try Again
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
