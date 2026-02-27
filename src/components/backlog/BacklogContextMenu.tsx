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
import type { Task } from "@/lib/types";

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
  task: Task;
  children: ReactNode;
  onUpdate: () => void;
}

export function BacklogContextMenu({
  task,
  children,
  onUpdate,
}: BacklogContextMenuProps) {
  const { labels: allLabels } = useLabels();
  const { stats } = useCycleStats();

  const assignedLabelIds = new Set(task.labels.map((l) => l.id));

  const availableCycles = stats
    .map((s) => s.cycleId)
    .sort((a, b) => a.localeCompare(b));

  const toggleLabel = async (labelId: string) => {
    if (assignedLabelIds.has(labelId)) {
      await db.tasks.removeLabel(task.id, labelId);
    } else {
      await db.tasks.addLabel(task.id, labelId);
    }
    onUpdate();
  };

  const removeAllLabels = async () => {
    for (const id of assignedLabelIds) {
      await db.tasks.removeLabel(task.id, id);
    }
    onUpdate();
  };

  const setEstimate = async (minutes: number | null) => {
    await db.tasks.update(task.id, { estimateMinutes: minutes });
    onUpdate();
  };

  const assignCycle = async (cycleId: string) => {
    await db.cycleItems.assign(task.id, cycleId);
    onUpdate();
  };

  const deleteTask = async () => {
    await db.tasks.delete(task.id);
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
                {opt.value === task.estimateMinutes && " *"}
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
              </ContextMenuItem>
            ))}
            {availableCycles.length === 0 && (
              <ContextMenuItem disabled>No cycles</ContextMenuItem>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuSeparator />

        {/* Delete */}
        <ContextMenuItem
          onClick={deleteTask}
          className="text-destructive focus:text-destructive"
        >
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
