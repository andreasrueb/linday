import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { Task } from "@/lib/types";

export function useTasks(params?: { backlog?: boolean }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const key = JSON.stringify(params);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await db.tasks.list(params);
      setTasks(data);
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { tasks, loading, refresh, setTasks };
}
