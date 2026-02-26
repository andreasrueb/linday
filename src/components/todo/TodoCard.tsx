import { Clock, Timer } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatDuration, formatEstimate } from "@/lib/format";
import { useTimer } from "@/hooks/useTimer";
import type { Todo } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";
import { LabelBadge } from "./LabelBadge";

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
  const showFooter = hasEstimate || hasTime;

  return (
    <Card
      onClick={onClick}
      className={cn(
        "cursor-pointer p-3 transition-colors hover:bg-accent/50",
        isActive && "border-l-2 border-l-amber-500",
        className,
      )}
    >
      {/* Title row */}
      <div className="flex items-start gap-2">
        <StatusBadge status={todo.status} className="mt-1" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {todo.title}
        </span>
      </div>

      {/* Labels */}
      {hasLabels && (
        <div className="mt-2 flex flex-wrap gap-1">
          {todo.todoLabels.map(({ label }) => (
            <LabelBadge key={label.id} label={label} />
          ))}
        </div>
      )}

      {/* Footer: estimate + timer */}
      {showFooter && (
        <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
          {hasEstimate && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatEstimate(todo.estimateMinutes)}
            </span>
          )}
          {hasTime && (
            <span
              className={cn(
                "inline-flex items-center gap-1",
                isActive && "text-amber-500",
              )}
            >
              <Timer className={cn("h-3 w-3", isActive && "animate-pulse")} />
              {formatDuration(elapsed)}
            </span>
          )}
        </div>
      )}
    </Card>
  );
}
