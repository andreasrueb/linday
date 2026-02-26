import { useMemo, useCallback, useState } from "react";
import { format, addDays, startOfToday } from "date-fns";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { TodoCard } from "@/components/todo/TodoCard";
import { StatusBadge } from "@/components/todo/StatusBadge";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";
import { useTodos } from "@/hooks/useTodos";
import { db } from "@/lib/db";
import { formatCycleDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Todo, TodoStatus } from "@/lib/types";

const BACKLOG_DROPPABLE = "backlog";
const DAY_COUNT = 10;
const COLUMN_WIDTH = 300;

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
  const prev = items[destIndex - 1]!;
  const next = items[destIndex]!;
  return (prev.position + next.position) / 2;
}

export function PlanningView() {
  const navigate = useNavigate();
  const onTodoClick = (todoId: string) => navigate({ to: "/todo/$id", params: { id: todoId } });
  const [createDialogOpen, setCreateDialogOpen] = useState(false);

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

  const { todos, loading, refresh, setTodos } = useTodos();

  // Split todos into backlog and per-day groups
  const { backlogTodos, dayTodosMap } = useMemo(() => {
    const backlog: Todo[] = [];
    const dayMap = new Map<string, Todo[]>();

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
      }
    }

    backlog.sort((a, b) => a.position - b.position);
    for (const list of dayMap.values()) {
      list.sort((a, b) => a.position - b.position);
    }

    return { backlogTodos: backlog, dayTodosMap: dayMap };
  }, [todos, dayColumns]);

  const handleCreateTodo = useCallback(
    async (data: {
      title: string;
      description?: string;
      status?: TodoStatus;
      estimateMinutes?: number;
    }) => {
      const position =
        backlogTodos.length > 0
          ? backlogTodos[backlogTodos.length - 1]!.position + 1000
          : 1000;
      await db.todos.create({
        title: data.title,
        description: data.description,
        estimateMinutes: data.estimateMinutes,
        position,
      });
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

      let destItems: Todo[];
      if (targetDroppable === BACKLOG_DROPPABLE) {
        destItems = backlogTodos.filter((t) => t.id !== todoId);
      } else {
        destItems = (dayTodosMap.get(targetDroppable) ?? []).filter(
          (t) => t.id !== todoId,
        );
      }

      const position = calcPosition(destItems, destIndex);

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
        refresh();
      }
    },
    [todos, backlogTodos, dayTodosMap, setTodos, refresh],
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <>
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="flex h-full">
          {/* Fixed backlog column */}
          <div
            className="flex shrink-0 flex-col border-r"
            style={{ width: COLUMN_WIDTH }}
          >
            {/* Backlog header */}
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <div className="flex items-center gap-2">
                <StatusBadge status="backlog" size={12} />
                <h2 className="text-[13px] font-medium">Backlog</h2>
                <span className="text-[11px] text-muted-foreground">
                  {backlogTodos.length}
                </span>
              </div>
              <button
                onClick={() => setCreateDialogOpen(true)}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              >
                <Plus className="h-4 w-4" />
              </button>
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
          <div className="flex-1 overflow-x-auto">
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
                        "flex items-center justify-between border-b px-3 py-2.5",
                        col.isToday && "border-b-2 border-b-primary",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <h2
                          className={cn(
                            "text-[13px] font-medium",
                            col.isToday && "text-primary",
                          )}
                        >
                          {formatCycleDate(col.id)}
                        </h2>
                        <span className="text-[11px] text-muted-foreground">
                          {dayTodos.length}
                        </span>
                      </div>
                      <button className="rounded p-0.5 text-muted-foreground hover:bg-accent/60 hover:text-foreground">
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>

                    <Droppable droppableId={col.id}>
                      {(provided, snapshot) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.droppableProps}
                          className={cn(
                            "min-h-0 flex-1 p-2",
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
          </div>
        </div>
      </DragDropContext>

      <CreateTodoDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onSubmit={handleCreateTodo}
      />
    </>
  );
}
