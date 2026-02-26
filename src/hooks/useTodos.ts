import { useCallback, useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { Todo } from "@/lib/types";

export function useTodos(params?: { cycleId?: string; backlog?: boolean }) {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState(true);

  const key = JSON.stringify(params);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await db.todos.list(params);
      setTodos(data);
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { todos, loading, refresh, setTodos };
}
