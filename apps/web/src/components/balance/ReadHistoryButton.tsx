import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readEverhourHistoryFn } from "@/atoms/everhour";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Reads Everhour's time and time off of the days `from` to `to`, and says how it went. */
export function ReadHistoryButton({ from, to }: { from: string; to: string }) {
  const read = useAtomSet(readEverhourHistoryFn, { mode: "promise" });
  const [state, setState] = useState<{ readonly _tag: "Idle" | "Reading" } | { readonly _tag: "Failed"; readonly message: string }>({
    _tag: "Idle",
  });

  const start = async () => {
    setState({ _tag: "Reading" });
    try {
      await read({ from, to });
      setState({ _tag: "Idle" });
    } catch {
      setState({ _tag: "Failed", message: "Everhour could not be read. Check the connection in Settings and try again." });
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-[12px] [&_svg]:size-3"
        disabled={state._tag === "Reading"}
        onClick={() => void start()}
      >
        <RefreshCw className={cn(state._tag === "Reading" && "animate-spin")} />
        {state._tag === "Reading" ? "Reading from Everhour..." : `Read ${formatDate(from)} to ${formatDate(to)} from Everhour`}
      </Button>
      {state._tag === "Failed" && <span className="text-[12px] text-destructive">{state.message}</span>}
    </span>
  );
}
