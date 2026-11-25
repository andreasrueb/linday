import { useMemo, useCallback } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useNavigate } from "@tanstack/react-router";
import { type Command, targetMinutesOn } from "@linday/shared";
import { BACKLOG_DROPPABLE, useDropHandler } from "@/components/layout/BoardDnd";
import { TodoCard } from "@/components/todo/TodoCard";
import { commandsFn, PLANNING_DAYS, planningAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useWorkSchedules } from "@/atoms/schedule";
import { linearKeysAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import type { PlanItem } from "@/data/Reads";
import { type Card, toCard } from "@/lib/cards";
import { addDays } from "@/lib/time";
import { formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { cn } from "@/lib/utils";

const COLUMN_WIDTH = 300;

const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_ITEMS: ReadonlyArray<PlanItem> = [];

/** The task right before `index` in `ids` without `movedId`; `null` for the top. */
const afterAt = (ids: ReadonlyArray<string>, movedId: string, index: number): string | null => {
  const others = ids.filter((id) => id !== movedId);
  return index > 0 ? (others[index - 1] ?? null) : null;
};

export function PlanningView() {
  const navigate = useNavigate();
  const onTaskClick = (taskId: string) => navigate({ to: "/todo/$id", params: { id: taskId } });
  const today = useToday();
  const schedules = useWorkSchedules();

  const days = useMemo(() => Array.from({ length: PLANNING_DAYS }, (_, i) => addDays(today, i)), [today]);

  const planningResult = useAtomValue(planningAtom(today));
  const items = AsyncResult.getOrElse(planningResult, () => NO_ITEMS);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const now = useNow(items.some((item) => item.task.runningSinceMs !== null));

  const cardsByDay = useMemo(() => {
    const byDay = new Map<string, Card[]>(days.map((day) => [day, []]));
    for (const item of items) byDay.get(item.day)?.push(toCard(item, item.day, today, now));
    return byDay;
  }, [items, days, today, now]);

  const runCommands = useAtomSet(commandsFn);

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId: taskId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;

      const from = source.droppableId;
      const to = destination.droppableId;
      const dayIds = (day: string) => (cardsByDay.get(day) ?? []).map((card) => card.item.task.id);
      let command: Command;
      if (from === BACKLOG_DROPPABLE) {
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
    [cardsByDay, runCommands],
  );
  useDropHandler(handleDragEnd);

  if (AsyncResult.isInitial(planningResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Loading...</div>
    );
  }

  if (AsyncResult.isFailure(planningResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-destructive">
        The plan could not be loaded.
      </div>
    );
  }

  return (
    <div className="h-full overflow-x-auto">
      <div className="flex h-full">
        {days.map((day) => {
          const cards = cardsByDay.get(day) ?? [];
          const isToday = day === today;
          const targetMinutes = targetMinutesOn(schedules, day);
          // What is still to do on the day: its budgets, else what is left of the estimates.
          const plannedMinutes = cards.reduce((sum, card) => sum + (card.column === "done" ? 0 : (card.minutes ?? 0)), 0);
          const overPlanned = targetMinutes > 0 && plannedMinutes > targetMinutes;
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
                <span
                  title={
                    targetMinutes === 0
                      ? "No hours on this day in your work schedule"
                      : overPlanned
                        ? "More is planned than the day has hours"
                        : "Planned against the day's hours"
                  }
                  className={cn(
                    "text-[11px] tabular-nums",
                    overPlanned ? "font-medium text-amber-600" : "text-muted-foreground",
                  )}
                >
                  {targetMinutes === 0
                    ? "No hours"
                    : plannedMinutes === 0
                      ? formatHours(targetMinutes)
                      : `${formatHours(plannedMinutes)} / ${formatHours(targetMinutes)}`}
                </span>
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
                                issueKey={keys.get(card.item.task.id)}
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
  );
}
