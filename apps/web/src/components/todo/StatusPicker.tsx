import type { CycleItemStatus, TaskStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge } from "./StatusBadge";

type AnyStatus = CycleItemStatus | TaskStatus;

const CYCLE_ITEM_OPTIONS: { value: CycleItemStatus; label: string }[] = [
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "done", label: "Done" },
];

const TASK_OPTIONS: { value: TaskStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "planned", label: "Planned" },
  { value: "in_progress", label: "In Progress" },
  { value: "done", label: "Done" },
];

const ALL_OPTIONS: { value: AnyStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "planned", label: "Planned" },
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "done", label: "Done" },
];

interface StatusPickerProps {
  status: AnyStatus;
  onChange: (status: AnyStatus) => void;
  /** Which set of options to show. Defaults to showing all. */
  variant?: "cycle_item" | "task" | "all";
}

export function StatusPicker({ status, onChange, variant = "all" }: StatusPickerProps) {
  const options =
    variant === "cycle_item"
      ? CYCLE_ITEM_OPTIONS
      : variant === "task"
        ? TASK_OPTIONS
        : ALL_OPTIONS;

  const current = options.find((o) => o.value === status) ?? ALL_OPTIONS.find((o) => o.value === status)!;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto justify-start gap-2 px-2 py-1.5 font-normal">
          <StatusBadge status={current.value} />
          {current.label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onClick={() => onChange(option.value)}
            className="gap-2"
          >
            <StatusBadge status={option.value} />
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
