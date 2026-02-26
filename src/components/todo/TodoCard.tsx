import { Timer, Triangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDuration, formatEstimate } from "@/lib/format";
import { useTimer } from "@/hooks/useTimer";
import type { Todo } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";
import { LabelBadge } from "./LabelBadge";
import { format, parseISO } from "date-fns";

interface TodoCardProps {
  todo: Todo;
  onClick?: () => void;
  className?: string;
}

export function TodoCard({ todo, onClick, className }: TodoCardProps) {
  const elapsed = useTimer(todo.timeEntries);
  const isActive = todo.status === "in_progress";
  const hasLabels = todo.todoLabels.length > 0;
  const hasEstimate = todo.estimateMinutes !== null;
  const hasTime = elapsed > 0;
  const hasMeta = hasEstimate || hasLabels || hasTime;

  return (
    <div
      onClick={onClick}
      className={cn(
        "group cursor-pointer rounded-lg border border-border bg-card p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-shadow hover:shadow-[0_2px_8px_rgba(0,0,0,0.08)]",
        className,
      )}
    >
      {/* Title row: status icon + title */}
      <div className="flex items-start gap-2">
        <StatusBadge status={todo.status} className="mt-0.5" />
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-foreground">
          {todo.title}
        </span>
      </div>

      {/* Metadata row */}
      {hasMeta && (
        <div className="mt-2 flex items-center gap-2 pl-[22px]">
          {hasEstimate && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
              <Triangle className="h-3 w-3" />
              {formatEstimate(todo.estimateMinutes)}
            </span>
          )}
          {hasTime && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 text-[11px] text-muted-foreground",
                isActive && "text-amber-500",
              )}
            >
              <Timer className={cn("h-3 w-3", isActive && "animate-pulse")} />
              {formatDuration(elapsed)}
            </span>
          )}
          {hasLabels &&
            todo.todoLabels.map(({ label }) => (
              <LabelBadge key={label.id} label={label} />
            ))}
        </div>
      )}

      {/* Created date */}
      <div className="mt-1.5 pl-[22px] text-[11px] text-muted-foreground/60">
        Created {format(parseISO(todo.createdAt), "MMM d")}
      </div>
    </div>
  );
}
