import type { Label } from "@/lib/types";

interface LabelBadgeProps {
  label: Label;
}

export function LabelBadge({ label }: LabelBadgeProps) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium leading-none"
      style={{ backgroundColor: `${label.color}18`, color: label.color }}
    >
      <span
        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: label.color }}
      />
      {label.name}
    </span>
  );
}
