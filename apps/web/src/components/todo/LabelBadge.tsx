import type { Label } from "@linday/shared";

interface LabelBadgeProps {
  label: Label;
  /** Show only the colored dot without text */
  compact?: boolean;
}

export function LabelBadge({ label, compact }: LabelBadgeProps) {
  if (compact) {
    return (
      <span
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: label.color }}
        title={label.name}
      />
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none"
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
