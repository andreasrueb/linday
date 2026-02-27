import { useState, useMemo, useCallback, useRef } from "react";
import { format, addDays, subDays, startOfToday, isFuture, parseISO } from "date-fns";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, AlertTriangle } from "lucide-react";
import { TodoCard } from "@/components/todo/TodoCard";
import { StatusBadge } from "@/components/todo/StatusBadge";
import { useCycleItems } from "@/hooks/useCycleItems";
import { db } from "@/lib/db";
import { formatCycleDate, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CycleItem, CycleItemStatus } from "@/lib/types";

interface TodayViewProps {
  /** Optional date to open the board on (e.g. a future cycle from sidebar) */
  initialDate?: string | null;
}

const STATUS_COLUMNS: { id: CycleItemStatus; label: string }[] = [
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In Progress" },
  { id: "done", label: "Done" },
];

/** Generate position value for inserting at a given index in a list. */
function calcPosition(items: CycleItem[], destIndex: number): number {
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

/** Sum total tracked seconds across all time entries for a list of cycle items. */
function totalTrackedSeconds(items: CycleItem[]): number {
  let total = 0;
  for (const item of items) {
    for (const entry of item.timeEntries) {
      if (entry.durationSeconds !== null) {
        total += entry.durationSeconds;
      } else if (entry.endedAt === null) {
        total += Math.floor(
          (Date.now() - new Date(entry.startedAt).getTime()) / 1000,
        );
      }
    }
  }
  return total;
}

export function TodayView({ initialDate }: TodayViewProps) {
  const navigate = useNavigate();
  const onTodoClick = (taskId: string) => navigate({ to: "/todo/$id", params: { id: taskId } });
  const [currentDate, setCurrentDate] = useState(() =>
    initialDate ?? format(startOfToday(), "yyyy-MM-dd"),
  );

  // Warning banner state for future-cycle in_progress attempts
  const [futureCycleWarning, setFutureCycleWarning] = useState(false);
  const pendingDrop = useRef<{
    itemId: string;
    status: CycleItemStatus;
    position: number;
  } | null>(null);

  const isFutureCycle = isFuture(parseISO(currentDate));

  const { items, loading, refresh, setItems } = useCycleItems(currentDate);

  // Split items into 3 groups by status
  const columnItems = useMemo(() => {
    const groups: Record<string, CycleItem[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };

    for (const item of items) {
      const bucket = groups[item.status];
      if (bucket) {
        bucket.push(item);
      } else {
        groups.todo!.push(item);
      }
    }

    for (const list of Object.values(groups)) {
      list.sort((a, b) => a.position - b.position);
    }

    return groups;
  }, [items]);

  // Summary stats
  const totalEstimateMinutes = useMemo(
    () => items.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0),
    [items],
  );

  const totalTracked = useMemo(() => totalTrackedSeconds(items), [items]);

  const completedCount = useMemo(
    () => items.filter((t) => t.status === "done").length,
    [items],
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

  // Execute a move (shared between normal drag-end and confirmed future-cycle move)
  const executeMove = useCallback(
    async (itemId: string, newStatus: CycleItemStatus, position: number) => {
      setItems((prev) =>
        prev.map((t) => {
          if (t.id !== itemId) {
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

      try {
        await db.cycleItems.move(itemId, { status: newStatus, position });
      } finally {
        refresh();
      }
    },
    [setItems, refresh],
  );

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

      const itemId = draggableId;
      const item = items.find((t) => t.id === itemId);
      if (!item) return;

      const newStatus = destination.droppableId as CycleItemStatus;
      const destIndex = destination.index;

      const destItems = (columnItems[newStatus] ?? []).filter(
        (t) => t.id !== itemId,
      );

      const position = calcPosition(destItems, destIndex);

      // Warn if trying to start work on a future cycle
      if (newStatus === "in_progress" && isFutureCycle) {
        pendingDrop.current = { itemId, status: newStatus, position };
        setFutureCycleWarning(true);
        return;
      }

      await executeMove(itemId, newStatus, position);
    },
    [items, columnItems, isFutureCycle, executeMove],
  );

  const confirmFutureCycleMove = useCallback(async () => {
    if (pendingDrop.current) {
      const { itemId, status, position } = pendingDrop.current;
      pendingDrop.current = null;
      setFutureCycleWarning(false);
      await executeMove(itemId, status, position);
    }
  }, [executeMove]);

  const cancelFutureCycleMove = useCallback(() => {
    pendingDrop.current = null;
    setFutureCycleWarning(false);
  }, []);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div className="flex items-center gap-1">
          <button
            onClick={goToPreviousDay}
            className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={goToToday}
            className="rounded px-2 py-0.5 text-[13px] font-semibold hover:bg-accent/60"
          >
            {formatCycleDate(currentDate)}
          </button>
          <button
            onClick={goToNextDay}
            className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
          <span>
            {completedCount}/{items.length} done
          </span>
          <span>
            {formatDuration(totalEstimateMinutes * 60)} est &middot;{" "}
            {formatDuration(totalTracked)} tracked
          </span>
        </div>
      </div>

      {/* Kanban columns */}
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="flex min-h-0 flex-1">
          {STATUS_COLUMNS.map((col) => {
            const colItems = columnItems[col.id] ?? [];
            return (
              <div
                key={col.id}
                className="flex flex-1 flex-col border-r last:border-r-0"
              >
                {/* Column header */}
                <div className="border-b px-3 py-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={col.id} size={12} />
                    <h3 className="text-[13px] font-medium">{col.label}</h3>
                    <span className="text-[11px] text-muted-foreground">
                      {colItems.length}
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
                        "min-h-0 flex-1 overflow-y-auto p-1",
                        snapshot.isDraggingOver && "bg-accent/30",
                      )}
                    >
                      <div className="flex flex-col">
                        {colItems.map((item, index) => (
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
                                  onClick={() => onTodoClick(item.task.id)}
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

      {/* Future cycle warning dialog */}
      {futureCycleWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="mx-4 w-full max-w-sm rounded-lg border bg-card p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[13px] font-semibold">Future cycle</h3>
                <p className="text-[12px] text-muted-foreground">
                  This todo is assigned to a future day ({formatCycleDate(currentDate)}). Starting work on it now will begin tracking time against that cycle.
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={cancelFutureCycleMove}
                className="rounded-md border px-3 py-1.5 text-[12px] font-medium hover:bg-accent/60"
              >
                Cancel
              </button>
              <button
                onClick={confirmFutureCycleMove}
                className="rounded-md bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              >
                Start anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
