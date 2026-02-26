import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { CycleStat } from "@/lib/types";

export function useCycleStats(params?: { from?: string; to?: string }) {
  const [stats, setStats] = useState<CycleStat[]>([]);
  const [loading, setLoading] = useState(true);

  const key = JSON.stringify(params);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await db.stats.cycles(params);
      setStats(data);
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { stats, loading, refresh };
}
