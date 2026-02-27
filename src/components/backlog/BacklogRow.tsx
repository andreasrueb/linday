import { format, parseISO } from "date-fns";
import { Triangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatEstimate } from "@/lib/format";
import { StatusBadge } from "@/components/todo/StatusBadge";
import { LabelBadge } from "@/components/todo/LabelBadge";
import type { Todo } from "@/lib/types";

interface BacklogRowProps {
  todo: Todo;
  onClick?: () => void;
  className?: string;
}

export function BacklogRow({ todo, onClick, className }: BacklogRowProps) {
  const hasLabels = todo.todoLabels.length > 0;
  const hasEstimate = todo.estimateMinutes !== null;

  return (
    <div
      onClick={onClick}
      className={cn(
        "group flex h-10 cursor-pointer items-center gap-3 border-b border-border/50 px-3 text-[13px] transition-colors hover:bg-accent/40",
        className,
      )}
    >
      {/* Status icon */}
      <StatusBadge status={todo.status} size={14} />

      {/* Title — takes remaining space, truncates */}
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {todo.title}
      </span>

      {/* Right-side metadata */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Labels */}
        {hasLabels && (
          <div className="flex items-center gap-1">
            {todo.todoLabels.map(({ label }) => (
              <LabelBadge key={label.id} label={label} />
            ))}
          </div>
        )}

        {/* Estimate */}
        {hasEstimate && (
          <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
            <Triangle className="h-3 w-3" />
            {formatEstimate(todo.estimateMinutes)}
          </span>
        )}

        {/* Created date */}
        <span className="w-14 text-right text-[11px] text-muted-foreground/60">
          {format(parseISO(todo.createdAt), "MMM d")}
        </span>
      </div>
    </div>
  );
}
