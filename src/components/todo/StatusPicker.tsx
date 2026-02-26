import type { TodoStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const STATUS_OPTIONS: { value: TodoStatus; label: string; color: string }[] = [
  { value: "backlog", label: "Backlog", color: "bg-muted-foreground" },
  { value: "todo", label: "Todo", color: "bg-blue-500" },
  { value: "in_progress", label: "In Progress", color: "bg-amber-500" },
  { value: "done", label: "Done", color: "bg-green-500" },
];

interface StatusPickerProps {
  status: TodoStatus;
  onChange: (status: TodoStatus) => void;
}

export function StatusPicker({ status, onChange }: StatusPickerProps) {
  const current = STATUS_OPTIONS.find((o) => o.value === status)!;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto justify-start gap-2 px-2 py-1.5 font-normal">
          <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${current.color}`} />
          {current.label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {STATUS_OPTIONS.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onClick={() => onChange(option.value)}
            className="gap-2"
          >
            <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${option.color}`} />
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
