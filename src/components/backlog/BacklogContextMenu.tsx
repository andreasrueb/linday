import { type ReactNode } from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useLabels } from "@/hooks/useLabels";
import { useCycleStats } from "@/hooks/useCycleStats";
import { formatCycleDate } from "@/lib/format";
import { db } from "@/lib/db";
import type { Todo } from "@/lib/types";

const ESTIMATE_OPTIONS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "5m", value: 5 },
  { label: "30m", value: 30 },
  { label: "1h", value: 60 },
  { label: "2h", value: 120 },
  { label: "4h", value: 240 },
  { label: "1d", value: 480 },
];

interface BacklogContextMenuProps {
  todo: Todo;
  children: ReactNode;
  onUpdate: () => void;
}

export function BacklogContextMenu({
  todo,
  children,
  onUpdate,
}: BacklogContextMenuProps) {
  const { labels: allLabels } = useLabels();
  const { stats } = useCycleStats();

  const assignedLabelIds = new Set(todo.todoLabels.map((tl) => tl.label.id));

  const availableCycles = stats
    .map((s) => s.cycleId)
    .sort((a, b) => a.localeCompare(b));

  const toggleLabel = async (labelId: string) => {
    if (assignedLabelIds.has(labelId)) {
      await db.todos.removeLabel(todo.id, labelId);
    } else {
      await db.todos.addLabel(todo.id, labelId);
    }
    onUpdate();
  };

  const removeAllLabels = async () => {
    for (const id of assignedLabelIds) {
      await db.todos.removeLabel(todo.id, id);
    }
    onUpdate();
  };

  const setEstimate = async (minutes: number | null) => {
    await db.todos.update(todo.id, { estimateMinutes: minutes });
    onUpdate();
  };

  const assignCycle = async (cycleId: string) => {
    await db.todos.update(todo.id, { cycleId });
    onUpdate();
  };

  const removeCycle = async () => {
    await db.todos.update(todo.id, { cycleId: null });
    onUpdate();
  };

  const deleteTodo = async () => {
    await db.todos.delete(todo.id);
    onUpdate();
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {/* Add Label sub-menu */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>Set Label</ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            <ContextMenuItem onClick={removeAllLabels}>
              <span className="mr-2 inline-block h-3 w-3 shrink-0 rounded-sm border border-muted-foreground/40" />
              No Label
            </ContextMenuItem>
            {allLabels.map((label) => (
              <ContextMenuItem
                key={label.id}
                onClick={() => toggleLabel(label.id)}
              >
                <span
                  className="mr-2 inline-block h-3 w-3 shrink-0 rounded-sm border"
                  style={{
                    backgroundColor: assignedLabelIds.has(label.id)
                      ? label.color
                      : "transparent",
                    borderColor: label.color,
                  }}
                />
                {label.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        {/* Set Estimate sub-menu */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>Set Estimate</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {ESTIMATE_OPTIONS.map((opt) => (
              <ContextMenuItem
                key={opt.label}
                onClick={() => setEstimate(opt.value)}
              >
                {opt.label}
                {opt.value === todo.estimateMinutes && " *"}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        {/* Assign to Cycle sub-menu */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>Assign to Cycle</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {availableCycles.map((cycleId) => (
              <ContextMenuItem
                key={cycleId}
                onClick={() => assignCycle(cycleId)}
              >
                {formatCycleDate(cycleId)}
                {cycleId === todo.cycleId && " *"}
              </ContextMenuItem>
            ))}
            {availableCycles.length === 0 && (
              <ContextMenuItem disabled>No cycles</ContextMenuItem>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>

        {/* Remove from Cycle */}
        {todo.cycleId && (
          <ContextMenuItem onClick={removeCycle}>
            Remove from Cycle
          </ContextMenuItem>
        )}

        <ContextMenuSeparator />

        {/* Delete */}
        <ContextMenuItem
          onClick={deleteTodo}
          className="text-destructive focus:text-destructive"
        >
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
