import { Timer, Triangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDuration, formatEstimate } from "@/lib/format";
import { useTimer } from "@/hooks/useTimer";
import type { CycleItemStatus, TaskStatus, Label, TimeEntry } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";
import { LabelBadge } from "./LabelBadge";
import { format, parseISO } from "date-fns";

interface TodoCardProps {
  title: string;
  status: CycleItemStatus | TaskStatus;
  estimateMinutes: number | null;
  labels: Label[];
  timeEntries: TimeEntry[];
  createdAt: string;
  onClick?: () => void;
  className?: string;
  /** Optional badge text like "Day 2" for continuations */
  badge?: string;
}

export function TodoCard({
  title,
  status,
  estimateMinutes,
  labels,
  timeEntries,
  createdAt,
  onClick,
  className,
  badge,
}: TodoCardProps) {
  const elapsed = useTimer(timeEntries);
  const isActive = status === "in_progress";
  const hasLabels = labels.length > 0;
  const hasEstimate = estimateMinutes !== null;
  const hasTime = elapsed > 0;
  const hasMeta = hasEstimate || hasLabels || hasTime || !!badge;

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
        <StatusBadge status={status} className="mt-0.5" />
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-foreground">
          {title}
        </span>
      </div>

      {/* Metadata row */}
      {hasMeta && (
        <div className="mt-2 flex items-center gap-2 pl-[22px]">
          {badge && (
            <span className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {badge}
            </span>
          )}
          {hasEstimate && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
              <Triangle className="h-3 w-3" />
              {formatEstimate(estimateMinutes)}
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
            labels.map((label) => (
              <LabelBadge key={label.id} label={label} />
            ))}
        </div>
      )}

      {/* Created date */}
      <div className="mt-1.5 pl-[22px] text-[11px] text-muted-foreground/60">
        Created {format(parseISO(createdAt), "MMM d")}
      </div>
    </div>
  );
}
