import { useState, useCallback, type KeyboardEvent } from "react";
import { Triangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "./StatusBadge";
import type { TodoStatus } from "@/lib/types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const STATUS_OPTIONS: { value: TodoStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "done", label: "Done" },
];

const ESTIMATE_OPTIONS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "5m", value: 5 },
  { label: "30m", value: 30 },
  { label: "1h", value: 60 },
  { label: "2h", value: 120 },
  { label: "4h", value: 240 },
  { label: "1d", value: 480 },
];

interface CreateTodoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: {
    title: string;
    description?: string;
    status?: TodoStatus;
    estimateMinutes?: number;
  }) => void;
}

export function CreateTodoDialog({
  open,
  onOpenChange,
  onSubmit,
}: CreateTodoDialogProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TodoStatus>("todo");
  const [estimate, setEstimate] = useState<number | null>(null);

  const reset = useCallback(() => {
    setTitle("");
    setDescription("");
    setStatus("todo");
    setEstimate(null);
  }, []);

  const handleSubmit = useCallback(() => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onSubmit({
      title: trimmed,
      description: description.trim() || undefined,
      status,
      estimateMinutes: estimate ?? undefined,
    });
    reset();
    onOpenChange(false);
  }, [title, description, status, estimate, onSubmit, onOpenChange, reset]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Enter" && e.metaKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit],
  );

  const currentStatus = STATUS_OPTIONS.find((o) => o.value === status)!;
  const currentEstimate = ESTIMATE_OPTIONS.find((o) => o.value === estimate);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) reset(); onOpenChange(v); }}>
      <DialogContent
        className="max-w-xl gap-0 overflow-hidden p-0"
        onKeyDown={handleKeyDown}
      >
        {/* Header */}
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <div className="flex h-5 w-5 items-center justify-center rounded bg-primary text-[9px] font-bold text-primary-foreground">
            L
          </div>
          <span className="text-xs text-muted-foreground">&rsaquo;</span>
          <DialogTitle className="text-[13px] font-medium">New issue</DialogTitle>
        </div>

        {/* Title input */}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Issue title"
          className="w-full border-none bg-transparent px-4 pt-3 pb-1 text-base font-medium outline-none placeholder:text-muted-foreground/60"
          autoFocus
        />

        {/* Description input */}
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add description..."
          className="min-h-[60px] w-full resize-none border-none bg-transparent px-4 pb-3 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/40"
          rows={2}
        />

        {/* Bottom toolbar */}
        <div className="flex items-center justify-between border-t bg-muted/30 px-4 py-2.5">
          <div className="flex items-center gap-1">
            {/* Status picker */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-[12px] font-medium text-foreground hover:bg-accent/50">
                  <StatusBadge status={currentStatus.value} size={12} />
                  {currentStatus.label}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {STATUS_OPTIONS.map((option) => (
                  <DropdownMenuItem
                    key={option.value}
                    onClick={() => setStatus(option.value)}
                    className="gap-2"
                  >
                    <StatusBadge status={option.value} size={12} />
                    {option.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Estimate picker */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-[12px] font-medium text-foreground hover:bg-accent/50">
                  <Triangle className="h-3 w-3 text-muted-foreground" />
                  {currentEstimate?.label ?? "Estimate"}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {ESTIMATE_OPTIONS.map((option) => (
                  <DropdownMenuItem
                    key={option.label}
                    onClick={() => setEstimate(option.value)}
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <Button
            size="sm"
            className="h-7 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
            onClick={handleSubmit}
            disabled={!title.trim()}
          >
            Create issue
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
