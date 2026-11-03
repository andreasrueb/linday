import { ChevronRight, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Label } from "@linday/shared";

interface BacklogGroupHeaderProps {
  label: Label | null;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  onAdd: () => void;
}

export function BacklogGroupHeader({
  label,
  count,
  collapsed,
  onToggle,
  onAdd,
}: BacklogGroupHeaderProps) {
  return (
    <div className="group/header flex h-9 items-center gap-1.5 bg-muted/30 px-2">
      <button
        onClick={onToggle}
        className="rounded p-0.5 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
      >
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 transition-transform",
            !collapsed && "rotate-90",
          )}
        />
      </button>

      {/* Label color dot + name, or "No Label" */}
      {label ? (
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: label.color }}
          />
          <span className="text-[13px] font-medium text-foreground">
            {label.name}
          </span>
        </div>
      ) : (
        <span className="text-[13px] font-medium text-foreground">
          No Label
        </span>
      )}

      <span className="text-[11px] text-muted-foreground">{count}</span>

      <button
        onClick={(e) => {
          e.stopPropagation();
          onAdd();
        }}
        aria-label="Add task"
        className="ml-auto rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent/60 hover:text-foreground group-hover/header:opacity-100"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
