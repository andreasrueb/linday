import { cn } from "@/lib/utils";

interface ProgressRingProps {
  /** Completion percentage 0–100 */
  value: number;
  /** Diameter in px (default 20) */
  size?: number;
  /** Stroke width in px (default 2.5) */
  strokeWidth?: number;
  /** Color variant — determines the progress arc color */
  variant?: "current" | "complete" | "default";
  className?: string;
}

export function ProgressRing({
  value,
  size = 20,
  strokeWidth = 2.5,
  variant = "default",
  className,
}: ProgressRingProps) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(value, 100) / 100) * circumference;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn("shrink-0", className)}
    >
      {/* Background track */}
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        className="text-border"
      />
      {/* Progress arc */}
      {value > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className={cn(
            variant === "complete" && "text-green-500",
            variant === "current" && "text-primary",
            variant === "default" && "text-muted-foreground/60",
          )}
        />
      )}
    </svg>
  );
}
