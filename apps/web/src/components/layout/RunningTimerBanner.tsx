import { useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Timer } from "lucide-react";
import { dayOf, runningMs } from "@linday/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commandFn, rejectionReason, runningTimerAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { formatClock, formatMs } from "@/lib/format";
import { localTimeToMs } from "@/lib/time";

/** A timer running this long was probably forgotten. */
const LONG_RUNNING_MS = 3 * 3_600_000;

const localZone = DateTime.zoneMakeLocal();

/** Offers to stop a timer that has been running for hours, now or at the time work really stopped. */
export function RunningTimerBanner() {
  const running = AsyncResult.getOrElse(useAtomValue(runningTimerAtom), () => null);
  const now = useNow(running !== null);
  const runCommand = useAtomSet(commandFn, { mode: "promise" });
  const [stopAt, setStopAt] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (running === null || runningMs(running.runningSinceMs, now, localZone) < LONG_RUNNING_MS) return null;

  const stopAtMs = localTimeToMs(dayOf(running.runningSinceMs, localZone), stopAt, localZone);
  const pause = async (atMs?: number) => {
    try {
      await runCommand({ _tag: "Pause", taskId: running.taskId, ...(atMs === undefined ? {} : { atMs }) });
      setError(null);
      setStopAt("");
    } catch (err) {
      setError(
        rejectionReason(err) === "InvalidInterval"
          ? "Pick a time after the start and not in the future."
          : "The timer could not be stopped.",
      );
    }
  };

  return (
    <div role="status" className="flex items-center gap-3 border-b bg-amber-50 px-4 py-2 text-[12px] text-amber-900">
      <Timer className="h-3.5 w-3.5 shrink-0" />
      <span>
        &ldquo;{running.title}&rdquo; has been running since {formatClock(running.runningSinceMs)} (
        {formatMs(runningMs(running.runningSinceMs, now, localZone))}).
      </span>
      <div className="ml-auto flex items-center gap-1.5">
        <Input
          value={stopAt}
          onChange={(e) => setStopAt(e.target.value)}
          placeholder="HH:mm"
          aria-label="Stopped at"
          className="h-7 w-16 bg-white px-1 text-[12px]"
        />
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-[12px]"
          disabled={stopAtMs === null}
          onClick={() => stopAtMs !== null && pause(stopAtMs)}
        >
          Stop at
        </Button>
        <Button size="sm" className="h-7 text-[12px]" onClick={() => pause()}>
          Stop now
        </Button>
      </div>
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
