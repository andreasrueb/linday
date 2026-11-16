import { useState, useEffect, useCallback } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { dayOf, type Command } from "@linday/shared";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { type BadgeStatus, StatusBadge, taskBadge } from "@/components/todo/StatusBadge";
import { EstimatePicker } from "@/components/todo/EstimatePicker";
import { EverhourTaskPicker } from "@/components/todo/EverhourTaskPicker";
import { LabelPicker } from "@/components/todo/LabelPicker";
import { LabelBadge } from "@/components/todo/LabelBadge";
import { TimeEntryList } from "@/components/todo/TimeEntryList";
import { commandFn, commandsFn, taskAtom } from "@/atoms/data";
import { linearLinkAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import { formatDay } from "@/lib/format";

interface TodoDetailViewProps {
  todoId: string;
}

const STATUS_LABELS: Record<BadgeStatus, string> = {
  backlog: "Backlog",
  todo: "Not started",
  paused: "Paused",
  in_progress: "In Progress",
  done: "Done",
};

const KIND_LABELS = { planned: "Planned", carried: "Carried over", worked: "Worked", unplanned: "Removed" } as const;

const localZone = DateTime.zoneMakeLocal();

export function TodoDetailView({ todoId: taskId }: TodoDetailViewProps) {
  const router = useRouter();
  const onBack = () => router.history.back();

  const detailResult = useAtomValue(taskAtom(taskId));
  const detail = Option.getOrNull(AsyncResult.getOrElse(detailResult, () => Option.none()));
  const task = detail?.task ?? null;
  const link = Option.getOrNull(AsyncResult.getOrElse(useAtomValue(linearLinkAtom(taskId)), () => Option.none()));
  // A linked task's title and description belong to Linear.
  const fromLinear = link?.state === "linked";
  const runCommand = useAtomSet(commandFn);
  const runCommands = useAtomSet(commandsFn);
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

  const handleTitleBlur = useCallback(() => {
    const trimmed = title.trim();
    if (!task || fromLinear) return;
    // A blank title is not saved; the saved one comes back.
    if (trimmed === "" || trimmed === task.title) {
      setTitle(task.title);
      return;
    }
    runCommand({ _tag: "UpdateTask", taskId, title: trimmed });
  }, [title, task, fromLinear, taskId, runCommand]);

  const handleDescriptionBlur = useCallback(() => {
    if (!task || fromLinear) return;
    const next = description === "" ? null : description;
    if (next === task.description) return;
    runCommand({ _tag: "UpdateTask", taskId, description: next });
  }, [description, task, fromLinear, taskId, runCommand]);

  const handleEstimateChange = useCallback(
    (minutes: number | null) => runCommand({ _tag: "UpdateTask", taskId, estimateMinutes: minutes }),
    [taskId, runCommand],
  );

  if (AsyncResult.isInitial(detailResult)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Loading...</div>
    );
  }

  if (!detail || !task) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Task not found</div>
    );
  }

  const running = task.runningSinceMs !== null;
  const badge = taskBadge(task.status, running);
  const actions: Array<{ label: string; commands: Command[] }> =
    task.status === "done"
      ? [{ label: "Reopen", commands: [{ _tag: "Reopen", taskId }] }]
      : [
          running
            ? { label: "Pause", commands: [{ _tag: "Pause", taskId }] }
            : { label: task.status === "started" ? "Resume" : "Start", commands: [{ _tag: "Start", taskId }] },
          { label: "Finish", commands: [{ _tag: "Finish", taskId }] },
        ];

  // Every day the task was on, or has time on, newest first.
  const runningDay = task.runningSinceMs === null ? null : dayOf(task.runningSinceMs, localZone);
  const days = [
    ...new Set([...detail.days.map((d) => d.day), ...detail.entries.map((e) => e.day), ...(runningDay ? [runningDay] : [])]),
  ].sort((a, b) => b.localeCompare(a));
  const kindOf = new Map(detail.days.map((d) => [d.day, d.kind]));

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
            readOnly={fromLinear}
            className="w-full border-none bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground/60"
            placeholder="Task title..."
          />

          {/* The Linear issue */}
          {link !== null && (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
              <a
                href={link.remote.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-foreground hover:underline"
              >
                {link.remote.identifier}
                <ExternalLink className="size-3" />
              </a>
              <span>&middot; {link.remote.stateName}</span>
              {link.remote.estimate !== null && <span>&middot; {link.remote.estimate} points</span>}
              {link.remote.labels.length > 0 && <span>&middot; {link.remote.labels.join(", ")}</span>}
              <span>
                &middot;{" "}
                {fromLinear
                  ? "Title and description come from Linear."
                  : "No longer yours in Linear; this task is local now."}
              </span>
            </div>
          )}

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
            readOnly={fromLinear}
            className="mt-4 min-h-[200px] w-full resize-none border-none bg-transparent text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/40"
            placeholder={fromLinear ? "No description in Linear" : "Add a description..."}
          />
        </div>

        {/* Right properties panel */}
        <div className="w-64 shrink-0 overflow-y-auto border-l bg-muted/20">
          <div className="flex flex-col gap-3 p-4">
            {/* Status, with the actions that change it */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Status
              </span>
              <div className="mt-1 flex items-center gap-2 px-2 py-1.5 text-[13px]">
                <StatusBadge status={badge} />
                <span>{STATUS_LABELS[badge]}</span>
              </div>
              <div className="mt-1 flex gap-1.5 px-2">
                {actions.map((action) => (
                  <Button
                    key={action.label}
                    variant="outline"
                    size="sm"
                    className="h-7 text-[12px]"
                    onClick={() => runCommands(action.commands)}
                  >
                    {action.label}
                  </Button>
                ))}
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

            <EverhourTaskPicker taskId={taskId} fromLinear={fromLinear} />

            <Separator />

            {/* Time tracked, per day */}
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Time Tracked
              </span>
              <div className="mt-1">
                {days.length === 0 ? (
                  <div className="px-2 py-1.5 text-[13px] text-muted-foreground">No time entries yet</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {days.map((day) => (
                      <div key={day}>
                        <div className="flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-muted-foreground">
                          <span>{formatDay(day, today)}</span>
                          {kindOf.has(day) && <span>&middot; {KIND_LABELS[kindOf.get(day)!]}</span>}
                        </div>
                        <TimeEntryList
                          taskId={taskId}
                          day={day}
                          entries={detail.entries.filter((e) => e.day === day)}
                          runningSinceMs={runningDay === day ? task.runningSinceMs : null}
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
