import { useState, useEffect, useCallback } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { StatusBadge } from "@/components/todo/StatusBadge";
import { EstimatePicker } from "@/components/todo/EstimatePicker";
import { LabelPicker } from "@/components/todo/LabelPicker";
import { LabelBadge } from "@/components/todo/LabelBadge";
import { TimeEntryList } from "@/components/todo/TimeEntryList";
import { taskAtom, taskCycleItemsAtom, updateTaskFn } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import { formatCycleDate } from "@/lib/format";

interface TodoDetailViewProps {
  todoId: string;
}

const STATUS_LABELS: Record<string, string> = {
  backlog: "Backlog",
  planned: "Planned",
  in_progress: "In Progress",
  done: "Done",
  todo: "Todo",
};

export function TodoDetailView({ todoId: taskId }: TodoDetailViewProps) {
  const router = useRouter();
  const onBack = () => router.history.back();

  const taskResult = useAtomValue(taskAtom(taskId));
  const cycleItems = AsyncResult.getOrElse(useAtomValue(taskCycleItemsAtom(taskId)), () => []);
  const task = AsyncResult.getOrElse(taskResult, () => null);
  const updateTask = useAtomSet(updateTaskFn, { mode: "promise" });
  const today = useToday();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  // Show the saved title and description, and whatever they change to.
  const savedTitle = task?.title;
  const savedDescription = task?.description;
  useEffect(() => {
    if (savedTitle !== undefined) setTitle(savedTitle);
  }, [savedTitle]);
  useEffect(() => {
    if (savedDescription !== undefined) setDescription(savedDescription ?? "");
  }, [savedDescription]);

  const handleTitleBlur = useCallback(async () => {
    const trimmed = title.trim();
    if (!task || trimmed === task.title) return;
    await updateTask({ id: taskId, changes: { title: trimmed } });
  }, [title, task, taskId, updateTask]);

  const handleDescriptionBlur = useCallback(async () => {
    if (!task) return;
    const newDesc = description || null;
    if (newDesc === (task.description ?? "")) return;
    await updateTask({ id: taskId, changes: { description: newDesc } });
  }, [description, task, taskId, updateTask]);

  const handleEstimateChange = useCallback(
    async (minutes: number | null) => {
      await updateTask({ id: taskId, changes: { estimateMinutes: minutes } });
    },
    [taskId, updateTask],
  );

  if (AsyncResult.isInitial(taskResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (!task) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Task not found
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <button
          onClick={onBack}
          className="rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbPage className="text-[13px]">{task.title}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      {/* Content area */}
      <div className="flex min-h-0 flex-1">
        {/* Center panel */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Title */}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={handleTitleBlur}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="w-full border-none bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground/60"
            placeholder="Task title..."
          />

          {/* Labels display */}
          {task.labels.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {task.labels.map((label) => (
                <LabelBadge key={label.id} label={label} />
              ))}
            </div>
          )}

          {/* Description */}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={handleDescriptionBlur}
            className="mt-4 min-h-[200px] w-full resize-none border-none bg-transparent text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/40"
            placeholder="Add a description..."
          />
        </div>

        {/* Right properties panel */}
        <div className="w-64 shrink-0 overflow-y-auto border-l bg-muted/20">
          <div className="flex flex-col gap-3 p-4">
            {/* Status (read-only, derived from cycle_items) */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Status
              </span>
              <div className="mt-1 flex items-center gap-2 px-2 py-1.5 text-[13px]">
                <StatusBadge status={task.status} />
                <span>{STATUS_LABELS[task.status] ?? task.status}</span>
              </div>
            </div>

            {/* Estimate */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Estimate
              </span>
              <div className="mt-1">
                <EstimatePicker value={task.estimateMinutes} onChange={handleEstimateChange} />
              </div>
            </div>

            {/* Labels */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Labels
              </span>
              <div className="mt-1">
                <LabelPicker taskId={taskId} currentLabels={task.labels} />
              </div>
            </div>

            <Separator />

            {/* Time Tracked — show entries grouped by cycle_item */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Time Tracked
              </span>
              <div className="mt-1">
                {cycleItems.length === 0 ? (
                  <div className="px-2 py-1.5 text-[13px] text-muted-foreground">
                    No time entries yet
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {cycleItems.map((item) => (
                      <div key={item.id}>
                        <div className="flex items-center gap-1.5 px-2 py-0.5">
                          <StatusBadge status={item.status} size={10} />
                          <span className="text-[11px] text-muted-foreground">
                            {formatCycleDate(item.cycleId, today)}
                          </span>
                        </div>
                        <TimeEntryList
                          cycleItemId={item.id}
                          cycleDate={item.cycleId}
                          timeEntries={item.timeEntries}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
