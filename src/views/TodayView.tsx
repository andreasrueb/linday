import { useState, useMemo, useCallback } from "react";
import { format, addDays, subDays, startOfToday } from "date-fns";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TodoCard } from "@/components/todo/TodoCard";
import { useTodos } from "@/hooks/useTodos";
import { db } from "@/lib/db";
import { formatCycleDate, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Todo, TodoStatus } from "@/lib/types";

interface TodayViewProps {
  onTodoClick: (todoId: string) => void;
}

const STATUS_COLUMNS: { id: TodoStatus; label: string }[] = [
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In Progress" },
  { id: "done", label: "Done" },
];

/** Generate position value for inserting at a given index in a list. */
function calcPosition(items: Todo[], destIndex: number): number {
  if (items.length === 0) return 1000;

  const first = items[0]!;
  const last = items[items.length - 1]!;

  if (destIndex <= 0) {
    return first.position - 1000;
  }
  if (destIndex >= items.length) {
    return last.position + 1000;
  }
  // Insert between two items
  const prev = items[destIndex - 1]!;
  const next = items[destIndex]!;
  return (prev.position + next.position) / 2;
}

/** Sum total tracked seconds across all time entries for a list of todos. */
function totalTrackedSeconds(todos: Todo[]): number {
  let total = 0;
  for (const todo of todos) {
    for (const entry of todo.timeEntries) {
      if (entry.durationSeconds !== null) {
        total += entry.durationSeconds;
      } else if (entry.endedAt === null) {
        // Active entry — count elapsed time up to now
        total += Math.floor(
          (Date.now() - new Date(entry.startedAt).getTime()) / 1000,
        );
      }
    }
  }
  return total;
}

export function TodayView({ onTodoClick }: TodayViewProps) {
  const [currentDate, setCurrentDate] = useState(() =>
    format(startOfToday(), "yyyy-MM-dd"),
  );

  const { todos, loading, refresh, setTodos } = useTodos({
    cycleId: currentDate,
  });

  // Split todos into 3 groups by status
  const columnTodos = useMemo(() => {
    const groups: Record<string, Todo[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };

    for (const todo of todos) {
      const bucket = groups[todo.status];
      if (bucket) {
        bucket.push(todo);
      } else {
        // Fallback: backlog items assigned to this cycle go into todo
        groups.todo!.push(todo);
      }
    }

    // Sort each group by position
    for (const list of Object.values(groups)) {
      list.sort((a, b) => a.position - b.position);
    }

    return groups;
  }, [todos]);

  // Summary stats
  const totalEstimateMinutes = useMemo(
    () =>
      todos.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0),
    [todos],
  );

  const totalTracked = useMemo(() => totalTrackedSeconds(todos), [todos]);

  const completedCount = useMemo(
    () => todos.filter((t) => t.status === "done").length,
    [todos],
  );

  // Navigation
  const goToPreviousDay = useCallback(() => {
    setCurrentDate((prev) =>
      format(subDays(new Date(prev + "T00:00:00"), 1), "yyyy-MM-dd"),
    );
  }, []);

  const goToNextDay = useCallback(() => {
    setCurrentDate((prev) =>
      format(addDays(new Date(prev + "T00:00:00"), 1), "yyyy-MM-dd"),
    );
  }, []);

  const goToToday = useCallback(() => {
    setCurrentDate(format(startOfToday(), "yyyy-MM-dd"));
  }, []);

  // Drag and drop
  const handleDragEnd = useCallback(
    async (result: DropResult) => {
      const { source, destination, draggableId } = result;

      if (!destination) return;
      if (
        source.droppableId === destination.droppableId &&
        source.index === destination.index
      ) {
        return;
      }

      const todoId = draggableId;
      const todo = todos.find((t) => t.id === todoId);
      if (!todo) return;

      const newStatus = destination.droppableId as TodoStatus;
      const destIndex = destination.index;

      // Destination list (excluding the dragged item)
      const destItems = (columnTodos[newStatus] ?? []).filter(
        (t) => t.id !== todoId,
      );

      const position = calcPosition(destItems, destIndex);

      // Optimistic update
      setTodos((prev) =>
        prev.map((t) => {
          if (t.id !== todoId) {
            // If moving to in_progress, pause other active tasks
            if (
              newStatus === "in_progress" &&
              t.status === "in_progress"
            ) {
              return { ...t, status: "todo" as const };
            }
            return t;
          }
          return { ...t, status: newStatus, position };
        }),
      );

      // Persist
      try {
        await db.todos.move(todoId, { status: newStatus, position });
      } finally {
        refresh();
      }
    },
    [todos, columnTodos, setTodos, refresh],
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Summary header */}
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={goToPreviousDay}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <button
            onClick={goToToday}
            className="text-sm font-semibold hover:underline"
          >
            {formatCycleDate(currentDate)}
          </button>
          <Button variant="ghost" size="icon" onClick={goToNextDay}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span>
            {completedCount} of {todos.length} completed
          </span>
          <span>
            {formatDuration(totalEstimateMinutes * 60)} estimated /{" "}
            {formatDuration(totalTracked)} tracked
          </span>
        </div>
      </div>

      {/* Kanban columns */}
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="flex min-h-0 flex-1">
          {STATUS_COLUMNS.map((col) => {
            const items = columnTodos[col.id] ?? [];
            return (
              <div key={col.id} className="flex flex-1 flex-col border-r last:border-r-0">
                {/* Column header */}
                <div className="border-b px-3 py-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">{col.label}</h3>
                    <span className="text-xs text-muted-foreground">
                      {items.length}
                    </span>
                  </div>
                </div>

                {/* Droppable area */}
                <Droppable droppableId={col.id}>
                  {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.droppableProps}
                      className={cn(
                        "min-h-0 flex-1 overflow-y-auto p-2",
                        snapshot.isDraggingOver && "bg-accent/30",
                      )}
                    >
                      <div className="flex flex-col gap-2">
                        {items.map((todo, index) => (
                          <Draggable
                            key={todo.id}
                            draggableId={todo.id}
                            index={index}
                          >
                            {(dragProvided, dragSnapshot) => (
                              <div
                                ref={dragProvided.innerRef}
                                {...dragProvided.draggableProps}
                                {...dragProvided.dragHandleProps}
                                className={cn(
                                  dragSnapshot.isDragging && "opacity-80",
                                )}
                              >
                                <TodoCard
                                  todo={todo}
                                  onClick={() => onTodoClick(todo.id)}
                                />
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                      </div>
                    </div>
                  )}
                </Droppable>
              </div>
            );
          })}
        </div>
      </DragDropContext>
    </div>
  );
}
