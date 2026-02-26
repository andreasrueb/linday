import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { CycleTimeEntry } from "@/lib/types";

/**
 * Lazily fetch time entries from the last N cycles with data (excluding a
 * given cycle). Used to compute the 7-day average work curve.
 * Does nothing when excludeCycleId is null.
 */
export function useRecentCycleTimeEntries(
  excludeCycleId: string | null,
  limit: number = 7,
) {
  const [entries, setEntries] = useState<CycleTimeEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!excludeCycleId) {
      setEntries([]);
      return;
    }
    setLoading(true);
    try {
      const data = await db.stats.recentCycleTimeEntries(excludeCycleId, limit);
      setEntries(data);
    } finally {
      setLoading(false);
    }
  }, [excludeCycleId, limit]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { entries, loading, refresh };
}
