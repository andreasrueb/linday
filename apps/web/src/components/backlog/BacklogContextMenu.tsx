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
import type { Command } from "@linday/shared";
import { commandsFn, labelsAtom, statsAtom } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import type { TaskSummary } from "@/data/Reads";
import { addDays } from "@/lib/time";
import { formatDay } from "@/lib/format";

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
  task: TaskSummary;
  children: ReactNode;
}

export function BacklogContextMenu({
  task,
  children,
}: BacklogContextMenuProps) {
  const allLabels = AsyncResult.getOrElse(useAtomValue(labelsAtom), () => []);
  const stats = AsyncResult.getOrElse(useAtomValue(statsAtom), () => ({ days: [], running: null }));
  const today = useToday();
  const runCommands = useAtomSet(commandsFn);
  const run = (command: Command) => runCommands([command]);

  const assignedLabelIds = task.labels.map((l) => l.id);

  // Today, tomorrow, and any later day that already has plans.
  const availableDays = [
    ...new Set([
      today,
      addDays(today, 1),
      ...stats.days.filter((s) => s.day >= today && s.plannedTasks > 0).map((s) => s.day),
    ]),
  ].sort((a, b) => a.localeCompare(b));

  const toggleLabel = (labelId: string) =>
    run({
      _tag: "SetLabels",
      taskId: task.id,
      labelIds: assignedLabelIds.includes(labelId)
        ? assignedLabelIds.filter((id) => id !== labelId)
        : [...assignedLabelIds, labelId],
    });
  const removeAllLabels = () => run({ _tag: "SetLabels", taskId: task.id, labelIds: [] });
  const setEstimate = (minutes: number | null) => run({ _tag: "UpdateTask", taskId: task.id, estimateMinutes: minutes });
  const planFor = (day: string) => run({ _tag: "Plan", taskId: task.id, day });
  const deleteTask = () => run({ _tag: "DeleteTask", taskId: task.id });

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
                    backgroundColor: assignedLabelIds.includes(label.id)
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
          <ContextMenuSubTrigger>Plan for</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {availableDays.map((day) => (
              <ContextMenuItem key={day} onClick={() => planFor(day)}>
                {formatDay(day, today)}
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
