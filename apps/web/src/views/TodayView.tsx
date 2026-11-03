import { useState, useMemo, useCallback } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
import { boardAtom, moveOnBoardFn } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useToday } from "@/atoms/today";
import { addDays, cyclePhase, trackedSeconds } from "@/data/time";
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
function calcPosition(items: ReadonlyArray<CycleItem>, destIndex: number): number {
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

const NO_ITEMS: ReadonlyArray<CycleItem> = [];

export function TodayView({ initialDate }: TodayViewProps) {
  const navigate = useNavigate();
  const onTodoClick = (taskId: string) => navigate({ to: "/todo/$id", params: { id: taskId } });
  const today = useToday();
  const [currentDate, setCurrentDate] = useState(() => initialDate ?? today);

  // A drop into In Progress on a future day waits here until the user
  // confirms it. While it is set, the warning banner shows.
  const [pendingStart, setPendingStart] = useState<{
    itemId: string;
    position: number;
  } | null>(null);

  const isFutureCycle = cyclePhase(currentDate, today) === "future";

  const board = useAtomValue(boardAtom(currentDate));
  const moveOnBoard = useAtomSet(moveOnBoardFn(currentDate), { mode: "promise" });
  const items = AsyncResult.getOrElse(board, () => NO_ITEMS);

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
      // Fresh arrays built above, so sorting in place is safe.
      list.sort((a, b) => a.position - b.position);
    }

    return groups;
  }, [items]);

  // Summary stats
  const totalEstimateMinutes = useMemo(
    () => items.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0),
    [items],
  );

  const now = useNow(
    items.some((item) => item.timeEntries.some((entry) => entry.endedAt === null)),
  );
  const totalTracked = items.reduce(
    (sum, item) => sum + trackedSeconds(item.timeEntries, now),
    0,
  );

  const completedCount = useMemo(
    () => items.filter((t) => t.status === "done").length,
    [items],
  );

  // Navigation
  // A pending start belongs to the day it was made on.
  const goToPreviousDay = useCallback(() => {
    setPendingStart(null);
    setCurrentDate((prev) => addDays(prev, -1));
  }, []);

  const goToNextDay = useCallback(() => {
    setPendingStart(null);
    setCurrentDate((prev) => addDays(prev, 1));
  }, []);

  const goToToday = useCallback(() => {
    setPendingStart(null);
    setCurrentDate(today);
  }, [today]);

  // Execute a move (shared between normal drag-end and confirmed future-cycle move).
  // The board shows it at once; queries refresh once it is saved.
  const executeMove = useCallback(
    async (itemId: string, newStatus: CycleItemStatus, position: number) => {
      await moveOnBoard({ id: itemId, status: newStatus, position });
    },
    [moveOnBoard],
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
        setPendingStart({ itemId, position });
        return;
      }

      await executeMove(itemId, newStatus, position);
    },
    [items, columnItems, isFutureCycle, executeMove],
  );

  const confirmFutureCycleMove = useCallback(async () => {
    if (!pendingStart) return;
    setPendingStart(null);
    await executeMove(pendingStart.itemId, "in_progress", pendingStart.position);
  }, [pendingStart, executeMove]);

  const cancelFutureCycleMove = useCallback(() => setPendingStart(null), []);

  if (AsyncResult.isInitial(board)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (AsyncResult.isFailure(board)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-destructive">
        This day could not be loaded.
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
            aria-label="Previous day"
            className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={goToToday}
            className="rounded px-2 py-0.5 text-[13px] font-semibold hover:bg-accent/60"
          >
            {formatCycleDate(currentDate, today)}
          </button>
          <button
            onClick={goToNextDay}
            aria-label="Next day"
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
      {pendingStart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="mx-4 w-full max-w-sm rounded-lg border bg-card p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[13px] font-semibold">Future cycle</h3>
                <p className="text-[12px] text-muted-foreground">
                  This todo is assigned to a future day ({formatCycleDate(currentDate, today)}). Starting work on it now will begin tracking time against that cycle.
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
