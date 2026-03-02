import { useCallback, useState } from "react";
import { Search, Trash2, AlertTriangle, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { db, type CleanupFinding, type CleanupResult } from "@/lib/db";

type CleanupState =
  | { step: "idle" }
  | { step: "analyzing" }
  | { step: "findings"; findings: CleanupFinding[] }
  | { step: "dry_run"; findings: CleanupFinding[]; result: CleanupResult }
  | { step: "applying" }
  | { step: "done"; result: CleanupResult }
  | { step: "error"; message: string };

export function CleanupCard() {
  const [state, setState] = useState<CleanupState>({ step: "idle" });
  const [selectedTypes, setSelectedTypes] = useState<Set<CleanupFinding["type"]>>(new Set());

  const handleAnalyze = useCallback(async () => {
    setState({ step: "analyzing" });
    try {
      const findings = await db.admin.analyzeCleanup();
      setState({ step: "findings", findings });
      setSelectedTypes(new Set(findings.map((f) => f.type)));
    } catch (err) {
      setState({
        step: "error",
        message: err instanceof Error ? err.message : "Analysis failed",
      });
    }
  }, []);

  const toggleType = useCallback((type: CleanupFinding["type"]) => {
    setSelectedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  const handleDryRun = useCallback(async () => {
    if (state.step !== "findings") return;
    try {
      const result = await db.admin.applyCleanup([...selectedTypes], { dryRun: true });
      setState({ step: "dry_run", findings: state.findings, result });
    } catch (err) {
      setState({
        step: "error",
        message: err instanceof Error ? err.message : "Dry run failed",
      });
    }
  }, [state, selectedTypes]);

  const handleApply = useCallback(async () => {
    setState({ step: "applying" });
    try {
      const result = await db.admin.applyCleanup([...selectedTypes], { dryRun: false });
      setState({ step: "done", result });
    } catch (err) {
      setState({
        step: "error",
        message: err instanceof Error ? err.message : "Cleanup failed",
      });
    }
  }, [selectedTypes]);

  const handleReset = useCallback(() => {
    setState({ step: "idle" });
    setSelectedTypes(new Set());
  }, []);

  const FINDING_LABELS: Record<CleanupFinding["type"], string> = {
    duplicate_labels: "Duplicate Labels",
    empty_tasks: "Empty Tasks",
    invalid_time_entries: "Invalid Time Entries",
    orphaned_cycle_items: "Orphaned Cycle Items",
  };

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Cleanup</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        Scan your data for issues like duplicates, empty records, and orphaned references.
      </p>

      <div className="mt-3">
        {state.step === "idle" && (
          <Button variant="outline" size="sm" onClick={handleAnalyze} className="gap-1.5 text-[12px]">
            <Search className="size-3.5" />
            Analyze Data
          </Button>
        )}

        {state.step === "analyzing" && (
          <p className="text-[12px] text-muted-foreground">Analyzing...</p>
        )}

        {(state.step === "findings" || state.step === "dry_run") && (
          <div className="flex flex-col gap-3">
            {state.findings.length === 0 ? (
              <div className="flex items-center gap-1.5 text-[12px] text-green-600">
                <Check className="size-3.5" />
                No issues found. Your data is clean!
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  {state.findings.map((finding) => (
                    <label
                      key={finding.type}
                      className="flex items-center gap-2 text-[12px] text-foreground"
                    >
                      <input
                        type="checkbox"
                        checked={selectedTypes.has(finding.type)}
                        onChange={() => toggleType(finding.type)}
                        className="rounded border-input"
                      />
                      <span className="font-medium">{FINDING_LABELS[finding.type]}</span>
                      <span className="text-muted-foreground">
                        — {finding.description}
                      </span>
                    </label>
                  ))}
                </div>

                {state.step === "dry_run" && (
                  <div className="overflow-hidden rounded border text-[11px]">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="px-3 py-1.5 text-left font-medium">Table</th>
                          <th className="px-3 py-1.5 text-right font-medium">Will Delete</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(state.result.deletedCounts).map(([table, count]) => (
                          <tr key={table} className="border-b last:border-b-0">
                            <td className="px-3 py-1.5 font-mono">{table}</td>
                            <td className="px-3 py-1.5 text-right text-red-500">-{count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex gap-2">
                  {state.step === "findings" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDryRun}
                      disabled={selectedTypes.size === 0}
                      className="text-[12px]"
                    >
                      Dry Run
                    </Button>
                  )}
                  {state.step === "dry_run" && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleApply}
                      className="gap-1.5 text-[12px]"
                    >
                      <Trash2 className="size-3" />
                      Apply Cleanup
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={handleReset} className="text-[12px]">
                    Cancel
                  </Button>
                </div>
              </>
            )}

            {state.findings.length === 0 && (
              <Button variant="ghost" size="sm" onClick={handleReset} className="w-fit text-[12px]">
                Done
              </Button>
            )}
          </div>
        )}

        {state.step === "applying" && (
          <p className="text-[12px] text-muted-foreground">Applying cleanup...</p>
        )}

        {state.step === "done" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-green-600">
              <Check className="size-3.5" />
              Cleanup completed
            </div>
            {Object.entries(state.result.deletedCounts).length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                Deleted:{" "}
                {Object.entries(state.result.deletedCounts)
                  .map(([table, count]) => `${count} from ${table}`)
                  .join(", ")}
              </p>
            )}
            <Button variant="ghost" size="sm" onClick={handleReset} className="w-fit text-[12px]">
              Done
            </Button>
          </div>
        )}

        {state.step === "error" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-destructive">
              <AlertTriangle className="size-3.5" />
              {state.message}
            </div>
            <Button variant="ghost" size="sm" onClick={handleReset} className="w-fit text-[12px]">
              Try Again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
