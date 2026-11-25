import { Timer, Triangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkdayMinutes } from "@/atoms/schedule";
import { formatEstimate, formatMs, formatShortDate } from "@/lib/format";
import type { Label } from "@linday/shared";
import { type BadgeStatus, StatusBadge } from "./StatusBadge";
import { LabelBadge } from "./LabelBadge";

interface TodoCardProps {
  title: string;
  /** The key of the ticket the task mirrors (`ENG-58`), shown before the title. */
  issueKey?: string | undefined;
  status: BadgeStatus;
  estimateMinutes: number | null;
  labels: ReadonlyArray<Label>;
  /** Time to show, running segment included. */
  trackedMs: number;
  createdAtMs: number;
  onClick?: () => void;
  className?: string;
  /** Optional badge text, e.g. "Carried over". */
  badge?: string;
}

export function TodoCard({
  title,
  issueKey,
  status,
  estimateMinutes,
  labels,
  trackedMs,
  createdAtMs,
  onClick,
  className,
  badge,
}: TodoCardProps) {
  const isActive = status === "in_progress";
  const hasLabels = labels.length > 0;
  const hasEstimate = estimateMinutes !== null;
  const workdayMinutes = useWorkdayMinutes();
  const hasTime = trackedMs >= 1000;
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
          {issueKey !== undefined && (
            <span className="mr-1.5 whitespace-nowrap font-mono text-[11px] font-normal text-muted-foreground">
              {issueKey}
            </span>
          )}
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
              {formatEstimate(estimateMinutes, workdayMinutes)}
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
              {formatMs(trackedMs)}
            </span>
          )}
          {hasLabels && labels.map((label) => <LabelBadge key={label.id} label={label} />)}
        </div>
      )}

      {/* Created date */}
      <div className="mt-1.5 pl-[22px] text-[11px] text-muted-foreground/60">Created {formatShortDate(createdAtMs)}</div>
    </div>
  );
}
