import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { CycleTimeEntry } from "@/lib/types";

/**
 * Lazily fetch time entries for a cycle (enriched with todo title/status).
 * Does nothing when cycleId is null — used to defer loading until a CycleRow
 * is expanded.
 */
export function useCycleTimeEntries(cycleId: string | null) {
  const [entries, setEntries] = useState<CycleTimeEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!cycleId) {
      setEntries([]);
      return;
    }
    setLoading(true);
    try {
      const data = await db.stats.cycleTimeEntries(cycleId);
      setEntries(data);
    } finally {
      setLoading(false);
    }
  }, [cycleId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { entries, loading, refresh };
}
