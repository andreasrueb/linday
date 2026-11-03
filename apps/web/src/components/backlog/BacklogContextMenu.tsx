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
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  addLabelFn,
  assignFn,
  cycleStatsAtom,
  deleteTaskFn,
  labelsAtom,
  removeLabelFn,
  updateTaskFn,
} from "@/atoms/data";
import { useToday } from "@/atoms/today";
import { addDays } from "@/data/time";
import { formatCycleDate } from "@/lib/format";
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
}

export function BacklogContextMenu({
  task,
  children,
}: BacklogContextMenuProps) {
  const allLabels = AsyncResult.getOrElse(useAtomValue(labelsAtom), () => []);
  const stats = AsyncResult.getOrElse(useAtomValue(cycleStatsAtom), () => []);
  const today = useToday();
  const addLabel = useAtomSet(addLabelFn, { mode: "promise" });
  const removeLabel = useAtomSet(removeLabelFn, { mode: "promise" });
  const updateTask = useAtomSet(updateTaskFn, { mode: "promise" });
  const assign = useAtomSet(assignFn, { mode: "promise" });
  const removeTask = useAtomSet(deleteTaskFn, { mode: "promise" });

  const assignedLabelIds = new Set(task.labels.map((l) => l.id));

  // Today, tomorrow, and any later day that already has items.
  const availableCycles = [
    ...new Set([
      today,
      addDays(today, 1),
      ...stats.map((s) => s.cycleId).filter((cycleId) => cycleId >= today),
    ]),
  ].sort((a, b) => a.localeCompare(b));

  const toggleLabel = async (labelId: string) => {
    if (assignedLabelIds.has(labelId)) {
      await removeLabel({ taskId: task.id, labelId });
    } else {
      await addLabel({ taskId: task.id, labelId });
    }
  };

  const removeAllLabels = async () => {
    for (const labelId of assignedLabelIds) {
      await removeLabel({ taskId: task.id, labelId });
    }
  };

  const setEstimate = async (minutes: number | null) => {
    await updateTask({ id: task.id, changes: { estimateMinutes: minutes } });
  };

  const assignCycle = async (cycleId: string) => {
    await assign({ taskId: task.id, cycleId });
  };

  const deleteTask = async () => {
    await removeTask(task.id);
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
                {formatCycleDate(cycleId, today)}
              </ContextMenuItem>
            ))}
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
