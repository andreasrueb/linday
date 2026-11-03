import { useCallback, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { useAtomSet } from "@effect/atom-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { resetAllDataFn } from "@/atoms/data";

type ResetState =
  | { step: "idle" }
  | { step: "confirming" }
  | { step: "resetting" }
  | { step: "done" }
  | { step: "error"; message: string };

export function DangerZoneCard() {
  const resetAllData = useAtomSet(resetAllDataFn, { mode: "promise" });
  const [state, setState] = useState<ResetState>({ step: "idle" });
  const [confirmText, setConfirmText] = useState("");

  const handleStartReset = useCallback(() => {
    setConfirmText("");
    setState({ step: "confirming" });
  }, []);

  const handleReset = useCallback(async () => {
    setState({ step: "resetting" });
    try {
      await resetAllData();
      setState({ step: "done" });
    } catch (err) {
      setState({
        step: "error",
        message: err instanceof Error && err.message ? err.message : "Reset failed",
      });
    }
  }, [resetAllData]);

  const handleCancel = useCallback(() => {
    setState({ step: "idle" });
    setConfirmText("");
  }, []);

  return (
    <div className="rounded-lg border border-destructive/30 bg-card p-5">
      <h3 className="text-[13px] font-semibold text-destructive">Danger Zone</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        Irreversible actions. Export your data first if you want a backup.
      </p>

      <div className="mt-3">
        {state.step === "idle" && (
          <Button
            variant="destructive"
            size="sm"
            onClick={handleStartReset}
            className="text-[12px]"
          >
            Reset All Data
          </Button>
        )}

        {state.step === "confirming" && (
          <div className="rounded border border-destructive/30 bg-destructive/5 p-3">
            <p className="text-[12px] font-medium text-destructive">
              This will permanently delete ALL data. Type DELETE ALL DATA to confirm.
            </p>
            <div className="mt-2 flex gap-2">
              <Input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Type DELETE ALL DATA"
                className="h-8 max-w-[240px] text-[12px]"
              />
              <Button
                variant="destructive"
                size="sm"
                disabled={confirmText !== "DELETE ALL DATA"}
                onClick={handleReset}
                className="text-[12px]"
              >
                Confirm Reset
              </Button>
              <Button variant="ghost" size="sm" onClick={handleCancel} className="text-[12px]">
                Cancel
              </Button>
            </div>
          </div>
        )}

        {state.step === "resetting" && (
          <p className="text-[12px] text-muted-foreground">Resetting...</p>
        )}

        {state.step === "done" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-green-600">
              <Check className="size-3.5" />
              All data has been deleted.
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.location.reload()}
              className="w-fit text-[12px]"
            >
              Reload Page
            </Button>
          </div>
        )}

        {state.step === "error" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-destructive">
              <AlertTriangle className="size-3.5" />
              {state.message}
            </div>
            <Button variant="ghost" size="sm" onClick={handleCancel} className="w-fit text-[12px]">
              Try Again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
