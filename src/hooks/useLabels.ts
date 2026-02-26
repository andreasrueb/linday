import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { Label } from "@/lib/types";

export function useLabels() {
  const [labels, setLabels] = useState<Label[]>([]);

  const refresh = useCallback(async () => {
    const data = await db.labels.list();
    setLabels(data);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { labels, refresh };
}
