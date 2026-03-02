import { useEffect, useRef, useState } from "react";
import type { TimeEntry } from "@/lib/types";

export function useTimer(timeEntries: TimeEntry[]) {
  const [elapsed, setElapsed] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);

    const completedSeconds = timeEntries
      .filter((e) => e.durationSeconds !== null)
      .reduce((sum, e) => sum + (e.durationSeconds ?? 0), 0);

    const activeEntry = timeEntries.find((e) => e.endedAt === null);

    if (activeEntry) {
      const updateElapsed = () => {
        const activeSeconds = Math.floor(
          (Date.now() - new Date(activeEntry.startedAt).getTime()) / 1000,
        );
        setElapsed(completedSeconds + activeSeconds);
      };
      updateElapsed();
      intervalRef.current = setInterval(updateElapsed, 1000);
    } else {
      setElapsed(completedSeconds);
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [timeEntries]);

  return elapsed;
}
