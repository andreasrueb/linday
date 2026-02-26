import { isToday, parseISO } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatCycleDate, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CycleStat } from "@/lib/types";
import { CycleChart } from "./CycleChart";

interface CycleRowProps {
  stat: CycleStat;
  isExpanded?: boolean;
}

export function CycleRow({ stat, isExpanded }: CycleRowProps) {
  const isCurrent = isToday(parseISO(stat.cycleId));
  const completionPct =
    stat.totalTodos > 0
      ? Math.round((stat.completedTodos / stat.totalTodos) * 100)
      : 0;
  const isComplete =
    stat.totalTodos > 0 && stat.completedTodos === stat.totalTodos;
  const estimatedSeconds = stat.totalEstimateMinutes * 60;

  return (
    <Card
      className={cn(
        "transition-colors",
        isCurrent && "border-primary/40 bg-accent/30",
      )}
    >
      <div className="flex items-center gap-4 p-4">
        {/* Timeline dot */}
        <div className="flex flex-col items-center self-stretch">
          <div
            className={cn(
              "mt-1 h-2.5 w-2.5 shrink-0 rounded-full",
              isCurrent ? "bg-primary" : isComplete ? "bg-green-500" : "bg-muted-foreground/40",
            )}
          />
          {isExpanded && (
            <div className="mt-1 w-px flex-1 bg-border" />
          )}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1 space-y-2">
          {/* Top row: date, badge, task count, time */}
          <div className="flex items-center gap-3">
            <span
              className={cn(
                "shrink-0 text-sm font-medium",
                isCurrent ? "text-primary" : "text-foreground",
              )}
            >
              {formatCycleDate(stat.cycleId)}
            </span>

            {isCurrent ? (
              <Badge className="bg-blue-500/15 text-blue-600 hover:bg-blue-500/20 border-blue-500/20">
                Current
              </Badge>
            ) : isComplete ? (
              <Badge className="bg-green-500/15 text-green-600 hover:bg-green-500/20 border-green-500/20">
                Completed
              </Badge>
            ) : null}

            <div className="ml-auto flex items-center gap-4 text-xs text-muted-foreground">
              <span>
                {stat.completedTodos}/{stat.totalTodos} tasks
              </span>
              <span>
                {formatDuration(stat.totalTrackedSeconds)}
                {" / "}
                {estimatedSeconds > 0
                  ? formatDuration(estimatedSeconds)
                  : "--"}
              </span>
              <span className="font-medium tabular-nums text-foreground">
                {completionPct}%
              </span>
            </div>
          </div>

          {/* Progress bar */}
          <Progress
            value={completionPct}
            className={cn("h-1.5", isExpanded && "h-2")}
          />

          {/* Expanded detail for current cycle */}
          {isExpanded && (
            <div className="pt-2">
              <CycleChart stat={stat} />
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
