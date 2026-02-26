import { cn } from "@/lib/utils";
import type { TodoStatus } from "@/lib/types";

const statusColors: Record<TodoStatus, string> = {
  backlog: "bg-muted-foreground",
  todo: "bg-blue-500",
  in_progress: "bg-amber-500",
  done: "bg-green-500",
};

interface StatusBadgeProps {
  status: TodoStatus;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  return (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", statusColors[status], className)}
      aria-label={status.replace("_", " ")}
    />
  );
}
