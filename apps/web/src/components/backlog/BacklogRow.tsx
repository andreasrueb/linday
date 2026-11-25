import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Triangle } from "lucide-react";
import { linearKeysAtom } from "@/atoms/linear";
import { cn } from "@/lib/utils";
import { useWorkdayMinutes } from "@/atoms/schedule";
import { formatEstimate, formatShortDate } from "@/lib/format";
import { StatusBadge, taskBadge } from "@/components/todo/StatusBadge";
import { LabelBadge } from "@/components/todo/LabelBadge";
import { Highlighted } from "./Highlighted";
import type { TaskSummary } from "@/data/Reads";

interface BacklogRowProps {
  task: TaskSummary;
  /** The backlog search, whose words are marked in the title and key. */
  query?: string;
  onClick?: () => void;
  className?: string;
}

const NO_KEYS: ReadonlyMap<string, string> = new Map();

export function BacklogRow({ task, query = "", onClick, className }: BacklogRowProps) {
  const hasLabels = task.labels.length > 0;
  const hasEstimate = task.estimateMinutes !== null;
  const workdayMinutes = useWorkdayMinutes();
  const issueKey = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS).get(task.id);

  return (
    <div
      onClick={onClick}
      className={cn(
        "group flex h-10 cursor-pointer items-center gap-3 border-b border-border/50 px-3 text-[13px] transition-colors hover:bg-accent/40",
        className,
      )}
    >
      {/* Status icon */}
      <StatusBadge status={taskBadge(task.status, task.runningSinceMs !== null)} size={14} />

      {/* The Linear issue the task mirrors */}
      {issueKey !== undefined && (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          <Highlighted text={issueKey} query={query} />
        </span>
      )}

      {/* Title — takes remaining space, truncates */}
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        <Highlighted text={task.title} query={query} />
      </span>

      {/* Right-side metadata */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Labels */}
        {hasLabels && (
          <div className="flex items-center gap-1">
            {task.labels.map((label) => (
              <LabelBadge key={label.id} label={label} />
            ))}
          </div>
        )}

        {/* Estimate */}
        {hasEstimate && (
          <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
            <Triangle className="h-3 w-3" />
            {formatEstimate(task.estimateMinutes, workdayMinutes)}
          </span>
        )}

        {/* Created date */}
        <span className="w-14 text-right text-[11px] text-muted-foreground/60">
          {formatShortDate(task.createdAtMs)}
        </span>
      </div>
    </div>
  );
}
