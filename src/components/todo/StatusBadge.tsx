import { cn } from "@/lib/utils";
import type { CycleItemStatus, TaskStatus } from "@/lib/types";

interface StatusBadgeProps {
  status: CycleItemStatus | TaskStatus;
  className?: string;
  size?: number;
}

/**
 * Linear-style status icons.
 * - Backlog: dashed circle
 * - Planned: dotted circle (slightly different from backlog)
 * - Todo: empty circle
 * - In Progress: half-filled circle (amber)
 * - Done: filled circle with checkmark (green)
 */
export function StatusBadge({ status, className, size = 14 }: StatusBadgeProps) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      aria-label={status.replace("_", " ")}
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

        {status === "planned" && (
          <circle
            cx="7"
            cy="7"
            r="5.5"
            stroke="#60A5FA"
            strokeWidth="1.5"
            strokeDasharray="2 2"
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
