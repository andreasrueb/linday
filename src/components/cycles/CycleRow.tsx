import { useState } from "react";
import { isToday, parseISO, isFuture } from "date-fns";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ProgressRing } from "./ProgressRing";
import { CycleTimeline } from "./CycleTimeline";
import { formatCycleDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CycleStat } from "@/lib/types";

interface CycleRowProps {
  stat: CycleStat;
  defaultExpanded?: boolean;
  /** Whether this is the first row (no top connector line) */
  isFirst?: boolean;
  /** Whether this is the last row (no bottom connector line) */
  isLast?: boolean;
}

export function CycleRow({
  stat,
  defaultExpanded = false,
  isFirst = false,
  isLast = false,
}: CycleRowProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isCurrent = isToday(parseISO(stat.cycleId));
  const isFutureDay = isFuture(parseISO(stat.cycleId));
  const completionPct =
    stat.totalTodos > 0
      ? Math.round((stat.completedTodos / stat.totalTodos) * 100)
      : 0;
  const isComplete =
    stat.totalTodos > 0 && stat.completedTodos === stat.totalTodos;

  const dotVariant = isCurrent
    ? "current"
    : isComplete
      ? "complete"
      : isFutureDay
        ? "future"
        : "default";

  const ringVariant = isComplete
    ? "complete"
    : isCurrent
      ? "current"
      : "default";

  return (
    <div className="relative flex gap-3">
      {/* Timeline spine */}
      <div className="relative flex w-3 shrink-0 flex-col items-center">
        {/* Top connector line */}
        {!isFirst && (
          <div className="absolute top-0 h-[11px] w-px bg-border" />
        )}
        {/* Dot */}
        <div
          className={cn(
            "relative z-10 mt-[7px] h-3 w-3 shrink-0 rounded-full border-2",
            dotVariant === "current" &&
              "border-primary bg-primary",
            dotVariant === "complete" &&
              "border-green-500 bg-green-500",
            dotVariant === "future" &&
              "border-border bg-background",
            dotVariant === "default" &&
              "border-muted-foreground/40 bg-muted-foreground/40",
          )}
        />
        {/* Bottom connector line */}
        {!isLast && (
          <div className="w-px flex-1 bg-border" />
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 pb-4">
        {/* Clickable header row */}
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-3 rounded-md px-1 py-0.5 -ml-1 transition-colors hover:bg-accent/60"
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90",
            )}
          />

          {/* Date */}
          <span
            className={cn(
              "shrink-0 text-[13px] font-medium",
              isCurrent ? "text-primary" : "text-foreground",
            )}
          >
            {formatCycleDate(stat.cycleId)}
          </span>

          {/* Status badge */}
          {isCurrent ? (
            <Badge className="bg-blue-500/15 text-blue-600 hover:bg-blue-500/20 border-blue-500/20 text-[10px] px-1.5 py-0">
              Current
            </Badge>
          ) : isComplete ? (
            <Badge className="bg-green-500/15 text-green-600 hover:bg-green-500/20 border-green-500/20 text-[10px] px-1.5 py-0">
              Completed
            </Badge>
          ) : null}

          {/* Right-aligned stats */}
          <div className="ml-auto flex items-center gap-3">
            <ProgressRing
              value={completionPct}
              size={18}
              strokeWidth={2}
              variant={ringVariant}
            />
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {stat.completedTodos} done
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {stat.totalTodos} scope
            </span>
          </div>
        </button>

        {/* Expanded: Gantt timeline */}
        {expanded && (
          <div className="mt-2 ml-4 mr-1">
            <CycleTimeline cycleId={stat.cycleId} />
          </div>
        )}
      </div>
    </div>
  );
}
