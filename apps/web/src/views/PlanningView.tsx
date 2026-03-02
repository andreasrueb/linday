import { useMemo, useCallback, useState, useEffect } from "react";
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
import { useTasks } from "@/hooks/useTasks";
import { db } from "@/lib/db";
import { formatCycleDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CycleItem } from "@/lib/types";

const BACKLOG_DROPPABLE = "backlog";
const DAY_COUNT = 10;
const COLUMN_WIDTH = 300;

/** Generate position value for inserting at a given index in a sorted list. */
function calcPosition(
  items: { position: number }[],
  destIndex: number,
): number {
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
  const onTaskClick = (taskId: string) =>
    navigate({ to: "/todo/$id", params: { id: taskId } });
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

  // Backlog tasks (tasks with no cycle_items)
  const {
    tasks: backlogTasks,
    loading: backlogLoading,
    refresh: refreshBacklog,
    setTasks: setBacklogTasks,
  } = useTasks({ backlog: true });

  // Cycle items for visible day columns
  const [dayItemsMap, setDayItemsMap] = useState<Map<string, CycleItem[]>>(
    new Map(),
  );
  const [daysLoading, setDaysLoading] = useState(true);

  const refreshDays = useCallback(async () => {
    setDaysLoading(true);
    try {
      const entries = await Promise.all(
        dayColumns.map(async (col) => {
          const items = await db.cycleItems.list(col.id);
          return [col.id, items] as [string, CycleItem[]];
        }),
      );
      setDayItemsMap(new Map(entries));
    } finally {
      setDaysLoading(false);
    }
  }, [dayColumns]);

  useEffect(() => {
    refreshDays();
  }, [refreshDays]);

  const loading = backlogLoading || daysLoading;

  const refresh = useCallback(() => {
    refreshBacklog();
    refreshDays();
  }, [refreshBacklog, refreshDays]);

  const handleCreateTask = useCallback(
    async (data: {
      title: string;
      description?: string;
      estimateMinutes?: number;
    }) => {
      const position =
        backlogTasks.length > 0
          ? backlogTasks[backlogTasks.length - 1]!.position + 1000
          : 1000;
      await db.tasks.create({
        title: data.title,
        description: data.description,
        estimateMinutes: data.estimateMinutes,
        position,
      });
      refresh();
    },
    [backlogTasks, refresh],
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

      const targetDroppable = destination.droppableId;
      const destIndex = destination.index;

      if (
        source.droppableId === BACKLOG_DROPPABLE &&
        targetDroppable === BACKLOG_DROPPABLE
      ) {
        // Backlog -> Backlog: reorder within backlog
        const task = backlogTasks.find((t) => t.id === draggableId);
        if (!task) return;

        const destItems = backlogTasks.filter((t) => t.id !== draggableId);
        const position = calcPosition(destItems, destIndex);

        // Optimistic update
        setBacklogTasks((prev) =>
          prev.map((t) =>
            t.id === draggableId ? { ...t, position } : t,
          ),
        );

        try {
          await db.tasks.update(draggableId, { position });
        } finally {
          refresh();
        }
      } else if (
        source.droppableId === BACKLOG_DROPPABLE &&
        targetDroppable !== BACKLOG_DROPPABLE
      ) {
        // Backlog -> Day column: assign task to cycle
        const task = backlogTasks.find((t) => t.id === draggableId);
        if (!task) return;

        const dayItems = dayItemsMap.get(targetDroppable) ?? [];
        const position = calcPosition(dayItems, destIndex);

        try {
          await db.cycleItems.assign(draggableId, targetDroppable, {
            estimateMinutes: task.estimateMinutes ?? undefined,
            position,
          });
        } finally {
          refresh();
        }
      } else if (
        source.droppableId !== BACKLOG_DROPPABLE &&
        targetDroppable === BACKLOG_DROPPABLE
      ) {
        // Day column -> Backlog: unassign task from cycle
        // draggableId is the cycle_item.id — find the underlying taskId
        const sourceItems = dayItemsMap.get(source.droppableId) ?? [];
        const item = sourceItems.find((ci) => ci.id === draggableId);
        if (!item) return;

        try {
          await db.cycleItems.unassign(item.taskId, source.droppableId);
        } finally {
          refresh();
        }
      } else {
        // Day column -> Day column: move between dates (or reorder within same date)
        const sourceItems = dayItemsMap.get(source.droppableId) ?? [];
        const item = sourceItems.find((ci) => ci.id === draggableId);
        if (!item) return;

        if (source.droppableId === targetDroppable) {
          // Reorder within the same day
          const destItems = sourceItems.filter(
            (ci) => ci.id !== draggableId,
          );
          const position = calcPosition(destItems, destIndex);

          try {
            await db.cycleItems.move(item.id, {
              status: item.status,
              position,
            });
          } finally {
            refresh();
          }
        } else {
          // Move to a different day: unassign from old, assign to new
          const destItems = (dayItemsMap.get(targetDroppable) ?? []).filter(
            (ci) => ci.id !== draggableId,
          );
          const position = calcPosition(destItems, destIndex);

          try {
            await db.cycleItems.unassign(item.taskId, source.droppableId);
            await db.cycleItems.assign(item.taskId, targetDroppable, {
              estimateMinutes: item.estimateMinutes ?? undefined,
              position,
            });
          } finally {
            refresh();
          }
        }
      }
    },
    [backlogTasks, dayItemsMap, setBacklogTasks, refresh],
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
                  {backlogTasks.length}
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
                    {backlogTasks.map((task, index) => (
                      <Draggable
                        key={task.id}
                        draggableId={task.id}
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
                              title={task.title}
                              status={task.status}
                              estimateMinutes={task.estimateMinutes}
                              labels={task.labels}
                              timeEntries={[]}
                              createdAt={task.createdAt}
                              onClick={() => onTaskClick(task.id)}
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
                const dayItems = dayItemsMap.get(col.id) ?? [];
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
                          {dayItems.length}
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
                            {dayItems.map((item, index) => (
                              <Draggable
                                key={item.id}
                                draggableId={item.id}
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
                                      title={item.task.title}
                                      status={item.status}
                                      estimateMinutes={item.estimateMinutes}
                                      labels={item.task.labels}
                                      timeEntries={item.timeEntries}
                                      createdAt={item.task.createdAt}
                                      onClick={() =>
                                        onTaskClick(item.task.id)
                                      }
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
        onSubmit={handleCreateTask}
      />
    </>
  );
}
