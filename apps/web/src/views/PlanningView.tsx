import { useMemo, useCallback, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DragDropContext, Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { Command } from "@linday/shared";
import { TodoCard } from "@/components/todo/TodoCard";
import { StatusBadge, taskBadge } from "@/components/todo/StatusBadge";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";
import { backlogAtom, commandsFn, createTaskFn, PLANNING_DAYS, planningAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useToday } from "@/atoms/today";
import type { PlanItem, TaskSummary } from "@/data/Reads";
import { type Card, toCard } from "@/lib/cards";
import { addDays } from "@/lib/time";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

const BACKLOG_DROPPABLE = "backlog";
const COLUMN_WIDTH = 300;

const NO_TASKS: ReadonlyArray<TaskSummary> = [];
const NO_ITEMS: ReadonlyArray<PlanItem> = [];

/** The task right before `index` in `ids` without `movedId`; `null` for the top. */
const afterAt = (ids: ReadonlyArray<string>, movedId: string, index: number): string | null => {
  const others = ids.filter((id) => id !== movedId);
  return index > 0 ? (others[index - 1] ?? null) : null;
};

export function PlanningView() {
  const navigate = useNavigate();
  const onTaskClick = (taskId: string) => navigate({ to: "/todo/$id", params: { id: taskId } });
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const today = useToday();

  const days = useMemo(() => Array.from({ length: PLANNING_DAYS }, (_, i) => addDays(today, i)), [today]);

  const backlogResult = useAtomValue(backlogAtom(today));
  const planningResult = useAtomValue(planningAtom(today));
  const backlogTasks = AsyncResult.getOrElse(backlogResult, () => NO_TASKS);
  const items = AsyncResult.getOrElse(planningResult, () => NO_ITEMS);
  const now = useNow(
    items.some((item) => item.task.runningSinceMs !== null) ||
      backlogTasks.some((task) => task.runningSinceMs !== null),
  );

  const cardsByDay = useMemo(() => {
    const byDay = new Map<string, Card[]>(days.map((day) => [day, []]));
    for (const item of items) byDay.get(item.day)?.push(toCard(item, item.day, today, now));
    return byDay;
  }, [items, days, today, now]);

  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const runCommands = useAtomSet(commandsFn);

  const handleCreateTask = useCallback(
    async (data: { title: string; description?: string; estimateMinutes?: number }) => {
      await createTask(data);
    },
    [createTask],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId: taskId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;

      const from = source.droppableId;
      const to = destination.droppableId;
      const dayIds = (day: string) => (cardsByDay.get(day) ?? []).map((card) => card.item.task.id);
      let command: Command;
      if (from === BACKLOG_DROPPABLE && to === BACKLOG_DROPPABLE) {
        const ids = backlogTasks.map((task) => task.id);
        command = { _tag: "ReorderTask", taskId, afterTaskId: afterAt(ids, taskId, destination.index) };
      } else if (from === BACKLOG_DROPPABLE) {
        command = { _tag: "Plan", taskId, day: to, placement: { afterTaskId: afterAt(dayIds(to), taskId, destination.index) } };
      } else if (to === BACKLOG_DROPPABLE) {
        command = { _tag: "Unplan", taskId, day: from };
      } else if (from === to) {
        command = { _tag: "Reorder", taskId, day: to, placement: { afterTaskId: afterAt(dayIds(to), taskId, destination.index) } };
      } else {
        command = {
          _tag: "Reschedule",
          taskId,
          from,
          to,
          placement: { afterTaskId: afterAt(dayIds(to), taskId, destination.index) },
        };
      }
      runCommands([command]);
    },
    [backlogTasks, cardsByDay, runCommands],
  );

  if (AsyncResult.isInitial(backlogResult) || AsyncResult.isInitial(planningResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Loading...</div>
    );
  }

  if (AsyncResult.isFailure(backlogResult) || AsyncResult.isFailure(planningResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-destructive">
        The plan could not be loaded.
      </div>
    );
  }

  return (
    <>
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="flex h-full">
          {/* Fixed backlog column */}
          <div className="flex shrink-0 flex-col border-r" style={{ width: COLUMN_WIDTH }}>
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <div className="flex items-center gap-2">
                <StatusBadge status="backlog" size={12} />
                <h2 className="text-[13px] font-medium">Backlog</h2>
                <span className="text-[11px] text-muted-foreground">{backlogTasks.length}</span>
              </div>
              <button
                onClick={() => setCreateDialogOpen(true)}
                aria-label="Add task"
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
                  className={cn("flex-1 overflow-y-auto p-2", snapshot.isDraggingOver && "bg-accent/30")}
                >
                  <div className="flex flex-col gap-2">
                    {backlogTasks.map((task, index) => (
                      <Draggable key={task.id} draggableId={task.id} index={index}>
                        {(dragProvided, dragSnapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            {...dragProvided.dragHandleProps}
                            className={cn(dragSnapshot.isDragging && "opacity-80")}
                          >
                            <TodoCard
                              title={task.title}
                              status={taskBadge(task.status, task.runningSinceMs !== null)}
                              estimateMinutes={task.estimateMinutes}
                              labels={task.labels}
                              trackedMs={
                                task.trackedTotalMs + (task.runningSinceMs === null ? 0 : now - task.runningSinceMs)
                              }
                              createdAtMs={task.createdAtMs}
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
              {days.map((day) => {
                const cards = cardsByDay.get(day) ?? [];
                const isToday = day === today;
                return (
                  <div
                    key={day}
                    className={cn("flex h-full shrink-0 flex-col border-r", isToday && "bg-accent/20")}
                    style={{ width: COLUMN_WIDTH }}
                  >
                    <div
                      className={cn(
                        "flex items-center justify-between border-b px-3 py-2.5",
                        isToday && "border-b-2 border-b-primary",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <h2 className={cn("text-[13px] font-medium", isToday && "text-primary")}>
                          {formatDay(day, today)}
                        </h2>
                        <span className="text-[11px] text-muted-foreground">{cards.length}</span>
                      </div>
                    </div>

                    <Droppable droppableId={day}>
                      {(provided, snapshot) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.droppableProps}
                          className={cn("min-h-0 flex-1 p-2", snapshot.isDraggingOver && "bg-accent/30")}
                        >
                          <div className="flex flex-col gap-2">
                            {cards.map((card, index) => (
                              <Draggable key={card.item.task.id} draggableId={card.item.task.id} index={index}>
                                {(dragProvided, dragSnapshot) => (
                                  <div
                                    ref={dragProvided.innerRef}
                                    {...dragProvided.draggableProps}
                                    {...dragProvided.dragHandleProps}
                                    className={cn(dragSnapshot.isDragging && "opacity-80")}
                                  >
                                    <TodoCard
                                      title={card.item.task.title}
                                      status={card.badge}
                                      estimateMinutes={card.minutes}
                                      labels={card.item.task.labels}
                                      trackedMs={card.trackedMs}
                                      createdAtMs={card.item.task.createdAtMs}
                                      badge={card.item.kind === "carried" ? "Carried over" : undefined}
                                      onClick={() => onTaskClick(card.item.task.id)}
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

      <CreateTodoDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} onSubmit={handleCreateTask} />
    </>
  );
}
