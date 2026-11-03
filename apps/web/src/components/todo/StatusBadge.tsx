import type { TaskStatus } from "@linday/shared";
import { cn } from "@/lib/utils";

/** What a badge shows; boards and lists derive it from the task's state. */
export type BadgeStatus = "backlog" | "todo" | "paused" | "in_progress" | "done";

/** The badge of a task: running, paused (started but not running), done, or not started. */
export const taskBadge = (status: TaskStatus, running: boolean): BadgeStatus =>
  status === "done" ? "done" : running ? "in_progress" : status === "started" ? "paused" : "todo";

const LABELS: Record<BadgeStatus, string> = {
  backlog: "backlog",
  todo: "todo",
  paused: "paused",
  in_progress: "in progress",
  done: "done",
};

interface StatusBadgeProps {
  status: BadgeStatus;
  className?: string;
  size?: number;
}

/**
 * Linear-style status icons.
 * - Backlog: dashed circle
 * - Todo: empty circle
 * - Paused: amber circle with two bars (started, timer stopped)
 * - In Progress: half-filled circle (amber)
 * - Done: filled circle with checkmark (green)
 */
export function StatusBadge({ status, className, size = 14 }: StatusBadgeProps) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      aria-label={LABELS[status]}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 14 14"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {status === "backlog" && (
          <circle
            cx="7"
            cy="7"
            r="5.5"
            stroke="#9CA3AF"
            strokeWidth="1.5"
            strokeDasharray="3 2"
          />
        )}

        {status === "todo" && (
          <circle
            cx="7"
            cy="7"
            r="5.5"
            stroke="#9CA3AF"
            strokeWidth="1.5"
          />
        )}

        {status === "paused" && (
          <>
            <circle cx="7" cy="7" r="5.5" stroke="#F59E0B" strokeWidth="1.5" />
            <path d="M5.6 5v4M8.4 5v4" stroke="#F59E0B" strokeWidth="1.5" strokeLinecap="round" />
          </>
        )}

        {status === "in_progress" && (
          <>
            <circle
              cx="7"
              cy="7"
              r="5.5"
              stroke="#F59E0B"
              strokeWidth="1.5"
            />
            <path
              d="M7 1.5A5.5 5.5 0 0 0 7 12.5"
              fill="#F59E0B"
            />
          </>
        )}

        {status === "done" && (
          <>
            <circle cx="7" cy="7" r="6.25" fill="#5EAD56" />
            <path
              d="M4.5 7.2L6.2 8.9L9.5 5.5"
              stroke="white"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
    </span>
  );
}
