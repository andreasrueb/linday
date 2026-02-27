import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { CycleItem } from "@/lib/types";

export function useCycleItems(cycleId: string) {
  const [items, setItems] = useState<CycleItem[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await db.cycleItems.list(cycleId);
      setItems(data);
    } finally {
      setLoading(false);
    }
  }, [cycleId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { items, loading, refresh, setItems };
}
