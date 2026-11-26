import { useState, useMemo, useCallback } from "react";
import * as DateTime from "effect/DateTime";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, AlertTriangle } from "lucide-react";
import { type BoardColumn, type Command, isInterval } from "@linday/shared";
import { BACKLOG_DROPPABLE, useDropHandler } from "@/components/layout/BoardDnd";
import { DayHours } from "@/components/day/DayHours";
import { TimeOffChip } from "@/components/day/TimeOffChip";
import { BalanceChip } from "@/components/balance/BalanceChip";
import { TodoCard } from "@/components/todo/TodoCard";
import { type BadgeStatus, StatusBadge } from "@/components/todo/StatusBadge";
import { type Card, toCard } from "@/lib/cards";
import { boardAtom, moveOnBoardFn } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { linearKeysAtom } from "@/atoms/linear";
import { useDayOff, useDayTarget } from "@/atoms/schedule";
import { useToday } from "@/atoms/today";
import type { BoardItem } from "@/data/Reads";
import { addDays, dayPhase } from "@/lib/time";
import { formatDay, formatMs } from "@/lib/format";
import { cn } from "@/lib/utils";

interface TodayViewProps {
  /** Optional date to open the board on (e.g. a day picked elsewhere) */
  initialDate?: string | null;
}

const COLUMNS: { id: BoardColumn; label: string; badge: BadgeStatus }[] = [
  { id: "todo", label: "Todo", badge: "todo" },
  { id: "inProgress", label: "In Progress", badge: "in_progress" },
  { id: "done", label: "Done", badge: "done" },
];

const NO_KEYS: ReadonlyMap<string, string> = new Map();
const NO_ITEMS: ReadonlyArray<BoardItem> = [];

/** The commands that move `card` into `to`, after `afterTaskId` on `day`. */
const commandsForDrop = (card: Card, to: BoardColumn, day: string, afterTaskId: string | null): Command[] => {
  const { task } = card.item;
  const commands: Command[] = [];
  if (to !== card.column) {
    if (to === "inProgress") {
      if (task.status === "done") commands.push({ _tag: "Reopen", taskId: task.id });
      commands.push({ _tag: "Start", taskId: task.id });
    } else if (to === "todo") {
      if (task.runningSinceMs !== null) commands.push({ _tag: "Pause", taskId: task.id });
      if (task.status === "done") commands.push({ _tag: "Reopen", taskId: task.id });
    } else if (task.status !== "done") {
      commands.push({ _tag: "Finish", taskId: task.id });
    }
  }
  commands.push({ _tag: "Reorder", taskId: task.id, day, placement: { afterTaskId } });
  return commands;
};

export function TodayView({ initialDate }: TodayViewProps) {
  const navigate = useNavigate();
  const onTodoClick = (taskId: string) => navigate({ to: "/todo/$id", params: { id: taskId } });
  const today = useToday();
  const [currentDate, setCurrentDate] = useState(() => initialDate ?? today);

  // Starting work from another day's board starts it now, on today: that
  // waits here until the user confirms it.
  const [pendingStart, setPendingStart] = useState<ReadonlyArray<Command> | null>(null);

  const board = useAtomValue(boardAtom(currentDate));
  const dayOff = useDayOff(currentDate);
  const targetMinutes = useDayTarget(currentDate);
  const moveOnBoard = useAtomSet(moveOnBoardFn(currentDate));
  const runCommands = useCallback(
    (commands: ReadonlyArray<Command>) =>
      moveOnBoard({ commands, nowMs: DateTime.toEpochMillis(DateTime.nowUnsafe()) }),
    [moveOnBoard],
  );
  const items = AsyncResult.getOrElse(board, () => NO_ITEMS);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const now = useNow(items.some((item) => item.task.runningSinceMs !== null));

  const cards = useMemo(() => items.map((item) => toCard(item, currentDate, today, now)), [items, currentDate, today, now]);
  const columnCards = useMemo(() => {
    const groups: Record<BoardColumn, Card[]> = { todo: [], inProgress: [], done: [] };
    // Items come in board order, so each column keeps it.
    for (const card of cards) groups[card.column].push(card);
    return groups;
  }, [cards]);

  const plannedMinutes = items.reduce((sum, item) => sum + (item.plannedMinutes ?? 0), 0);
  const trackedMs = cards.reduce((sum, card) => sum + card.trackedMs, 0);
  // The day's stretches of work, for the breaks between them.
  const work = useMemo(
    () =>
      items.flatMap((item) =>
        item.entries.flatMap((entry) =>
          isInterval(entry) ? [{ startedAtMs: entry.startedAtMs, endedAtMs: entry.endedAtMs }] : [],
        ),
      ),
    [items],
  );
  const runningSinceMs =
    currentDate === today ? (items.find((item) => item.task.runningSinceMs !== null)?.task.runningSinceMs ?? null) : null;

  // A pending start belongs to the day it was made on.
  const goToDay = useCallback((day: string) => {
    setPendingStart(null);
    setCurrentDate(day);
  }, []);

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;

      // Back to the backlog drawer: off this day's plan.
      if (destination.droppableId === BACKLOG_DROPPABLE) {
        runCommands([{ _tag: "Unplan", taskId: draggableId, day: currentDate }]);
        return;
      }

      const to = destination.droppableId as BoardColumn;
      const others = columnCards[to].filter((c) => c.item.task.id !== draggableId);
      const afterTaskId = destination.index > 0 ? (others[destination.index - 1]?.item.task.id ?? null) : null;
      const card = cards.find((c) => c.item.task.id === draggableId);
      let commands: Command[];
      if (source.droppableId === BACKLOG_DROPPABLE) {
        // From the backlog drawer: planned for this day, and started or finished by the column.
        commands = [{ _tag: "Plan", taskId: draggableId, day: currentDate, placement: { afterTaskId } }];
        if (to === "inProgress") commands.push({ _tag: "Start", taskId: draggableId });
        if (to === "done") commands.push({ _tag: "Finish", taskId: draggableId });
      } else if (card) {
        commands = commandsForDrop(card, to, currentDate, afterTaskId);
      } else {
        return;
      }

      if (to === "inProgress" && card?.column !== "inProgress" && currentDate !== today) {
        setPendingStart(commands);
        return;
      }
      runCommands(commands);
    },
    [cards, columnCards, currentDate, today, runCommands],
  );

  useDropHandler(handleDragEnd);

  const confirmStart = useCallback(() => {
    if (!pendingStart) return;
    setPendingStart(null);
    runCommands(pendingStart);
  }, [pendingStart, runCommands]);

  if (AsyncResult.isInitial(board)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Loading...</div>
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
            onClick={() => goToDay(addDays(currentDate, -1))}
            aria-label="Previous day"
            className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => goToDay(today)}
            className="rounded px-2 py-0.5 text-[13px] font-semibold hover:bg-accent/60"
          >
            {formatDay(currentDate, today)}
          </button>
          <button
            onClick={() => goToDay(addDays(currentDate, 1))}
            aria-label="Next day"
            className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {dayOff !== null && <TimeOffChip off={dayOff} className="ml-1.5" />}
          {currentDate === today && <BalanceChip trackedMs={trackedMs} targetMinutes={targetMinutes} />}
        </div>

        <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
          <span>
            {columnCards.done.length}/{cards.length} done
          </span>
          <span>{formatMs(plannedMinutes * 60_000)} planned</span>
          <DayHours
            day={currentDate}
            today={today}
            trackedMs={trackedMs}
            work={work}
            runningSinceMs={runningSinceMs}
          />
        </div>
      </div>

      {/* Kanban columns */}
      <div className="flex min-h-0 flex-1">
          {COLUMNS.map((col) => {
            const colCards = columnCards[col.id];
            return (
              <div key={col.id} className="flex flex-1 flex-col border-r last:border-r-0">
                <div className="border-b px-3 py-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={col.badge} size={12} />
                    <h3 className="text-[13px] font-medium">{col.label}</h3>
                    <span className="text-[11px] text-muted-foreground">{colCards.length}</span>
                  </div>
                </div>

                <Droppable droppableId={col.id}>
                  {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.droppableProps}
                      className={cn("min-h-0 flex-1 overflow-y-auto p-1", snapshot.isDraggingOver && "bg-accent/30")}
                    >
                      <div className="flex flex-col">
                        {colCards.map((card, index) => (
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
                                  onClick={() => onTodoClick(card.item.task.id)}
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

      {/* Starting from another day's board */}
      {pendingStart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div
            role="dialog"
            aria-label="Start now"
            className="mx-4 w-full max-w-sm rounded-lg border bg-card p-4 shadow-lg"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[13px] font-semibold">Start now?</h3>
                <p className="text-[12px] text-muted-foreground">
                  This board is for {formatDay(currentDate, today).toLowerCase()} ({dayPhase(currentDate, today)}).
                  Starting work tracks time from now and puts the task on today&apos;s board.
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setPendingStart(null)}
                className="rounded-md border px-3 py-1.5 text-[12px] font-medium hover:bg-accent/60"
              >
                Cancel
              </button>
              <button
                onClick={confirmStart}
                className="rounded-md bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              >
                Start now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
