import { useMemo, useCallback } from "react";
import { format, addDays, startOfToday } from "date-fns";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { TodoCard } from "@/components/todo/TodoCard";
import { AddTodoInput } from "@/components/todo/AddTodoInput";
import { useTodos } from "@/hooks/useTodos";
import { db } from "@/lib/db";
import { formatCycleDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Todo } from "@/lib/types";

interface PlanningViewProps {
  onTodoClick: (todoId: string) => void;
}

const BACKLOG_DROPPABLE = "backlog";
const DAY_COUNT = 10;
const COLUMN_WIDTH = 280;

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

export function PlanningView({ onTodoClick }: PlanningViewProps) {
  // Generate day column IDs (today + 9 future days)
  const dayColumns = useMemo(() => {
    const today = startOfToday();
    return Array.from({ length: DAY_COUNT }, (_, i) => {
      const date = addDays(today, i);
      return {
        id: format(date, "yyyy-MM-dd"),
        isToday: i === 0,
      };
    });
  }, []);

  // Fetch ALL todos, then split client-side
  const { todos, loading, refresh, setTodos } = useTodos();

  // Split todos into backlog and per-day groups
  const { backlogTodos, dayTodosMap } = useMemo(() => {
    const backlog: Todo[] = [];
    const dayMap = new Map<string, Todo[]>();

    // Initialize day map with empty arrays for all visible days
    for (const col of dayColumns) {
      dayMap.set(col.id, []);
    }

    for (const todo of todos) {
      if (todo.cycleId === null || todo.status === "backlog") {
        backlog.push(todo);
      } else {
        const existing = dayMap.get(todo.cycleId);
        if (existing) {
          existing.push(todo);
        }
        // Todos assigned to days outside the visible range are ignored here
      }
    }

    // Sort each group by position
    backlog.sort((a, b) => a.position - b.position);
    for (const list of dayMap.values()) {
      list.sort((a, b) => a.position - b.position);
    }

    return { backlogTodos: backlog, dayTodosMap: dayMap };
  }, [todos, dayColumns]);

  const handleAddTodo = useCallback(
    async (title: string) => {
      // Position at end of backlog
      const position =
        backlogTodos.length > 0
          ? backlogTodos[backlogTodos.length - 1]!.position + 1000
          : 1000;
      await db.todos.create({ title, position });
      refresh();
    },
    [backlogTodos, refresh],
  );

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

      const targetDroppable = destination.droppableId;
      const destIndex = destination.index;

      // Determine destination list (excluding the dragged item)
      let destItems: Todo[];
      if (targetDroppable === BACKLOG_DROPPABLE) {
        destItems = backlogTodos.filter((t) => t.id !== todoId);
      } else {
        destItems = (dayTodosMap.get(targetDroppable) ?? []).filter(
          (t) => t.id !== todoId,
        );
      }

      const position = calcPosition(destItems, destIndex);

      // Optimistic update: update local state immediately
      setTodos((prev) =>
        prev.map((t) => {
          if (t.id !== todoId) return t;
          if (targetDroppable === BACKLOG_DROPPABLE) {
            return { ...t, status: "backlog" as const, cycleId: null, position };
          }
          return {
            ...t,
            status: t.status === "backlog" ? ("todo" as const) : t.status,
            cycleId: targetDroppable,
            position,
          };
        }),
      );

      // Persist
      try {
        if (targetDroppable === BACKLOG_DROPPABLE) {
          await db.todos.move(todoId, {
            status: "backlog",
            cycleId: null,
            position,
          });
        } else {
          await db.todos.move(todoId, {
            status: todo.status === "backlog" ? "todo" : todo.status,
            cycleId: targetDroppable,
            position,
          });
        }
      } finally {
        // Refresh to stay in sync
        refresh();
      }
    },
    [todos, backlogTodos, dayTodosMap, setTodos, refresh],
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="flex h-full">
        {/* Fixed backlog column */}
        <div
          className="flex shrink-0 flex-col border-r"
          style={{ width: COLUMN_WIDTH }}
        >
          <div className="border-b p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Backlog</h2>
              <span className="text-xs text-muted-foreground">
                {backlogTodos.length}
              </span>
            </div>
            <AddTodoInput onAdd={handleAddTodo} />
          </div>

          <Droppable droppableId={BACKLOG_DROPPABLE}>
            {(provided, snapshot) => (
              <div
                ref={provided.innerRef}
                {...provided.droppableProps}
                className={cn(
                  "flex-1 overflow-y-auto p-2",
                  snapshot.isDraggingOver && "bg-accent/30",
                )}
              >
                <div className="flex flex-col gap-2">
                  {backlogTodos.map((todo, index) => (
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

        {/* Horizontally scrollable day columns */}
        <ScrollArea className="flex-1">
          <div className="flex h-full">
            {dayColumns.map((col) => {
              const dayTodos = dayTodosMap.get(col.id) ?? [];
              return (
                <div
                  key={col.id}
                  className={cn(
                    "flex h-full shrink-0 flex-col border-r",
                    col.isToday && "bg-accent/20",
                  )}
                  style={{ width: COLUMN_WIDTH }}
                >
                  <div
                    className={cn(
                      "border-b p-3",
                      col.isToday && "border-b-2 border-b-primary",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <h2
                        className={cn(
                          "text-sm font-semibold",
                          col.isToday && "text-primary",
                        )}
                      >
                        {formatCycleDate(col.id)}
                      </h2>
                      <span className="text-xs text-muted-foreground">
                        {dayTodos.length}
                      </span>
                    </div>
                  </div>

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
                          {dayTodos.map((todo, index) => (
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
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
      </div>
    </DragDropContext>
  );
}
