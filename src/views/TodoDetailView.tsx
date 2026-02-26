import { useState, useEffect, useCallback } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { StatusPicker } from "@/components/todo/StatusPicker";
import { EstimatePicker } from "@/components/todo/EstimatePicker";
import { LabelPicker } from "@/components/todo/LabelPicker";
import { TimeEntryList } from "@/components/todo/TimeEntryList";
import { LabelBadge } from "@/components/todo/LabelBadge";
import { useTodos } from "@/hooks/useTodos";
import { db } from "@/lib/db";
import { formatCycleDate } from "@/lib/format";
import type { Todo, TodoStatus } from "@/lib/types";

interface TodoDetailViewProps {
  todoId: string;
  onBack: () => void;
  onTodoClick: (todoId: string) => void;
}

export function TodoDetailView({ todoId, onBack }: TodoDetailViewProps) {
  const { todos, refresh } = useTodos();
  const [todo, setTodo] = useState<Todo | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  // Find the todo from the list
  useEffect(() => {
    const found = todos.find((t) => t.id === todoId) ?? null;
    if (found) {
      setTodo(found);
      setTitle(found.title);
      setDescription(found.description ?? "");
    }
  }, [todos, todoId]);

  const handleTitleBlur = useCallback(async () => {
    const trimmed = title.trim();
    if (!todo || trimmed === todo.title) return;
    await db.todos.update(todoId, { title: trimmed });
    refresh();
  }, [title, todo, todoId, refresh]);

  const handleDescriptionBlur = useCallback(async () => {
    if (!todo) return;
    const newDesc = description || null;
    if (newDesc === (todo.description ?? "")) return;
    await db.todos.update(todoId, { description: newDesc });
    refresh();
  }, [description, todo, todoId, refresh]);

  const handleStatusChange = useCallback(
    async (status: TodoStatus) => {
      await db.todos.move(todoId, { status });
      refresh();
    },
    [todoId, refresh],
  );

  const handleEstimateChange = useCallback(
    async (minutes: number | null) => {
      await db.todos.update(todoId, { estimateMinutes: minutes });
      refresh();
    },
    [todoId, refresh],
  );

  if (!todo) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Button variant="ghost" size="icon" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Breadcrumb>
          <BreadcrumbList>
            {todo.cycleId && (
              <>
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <button onClick={onBack} className="cursor-pointer">
                      {formatCycleDate(todo.cycleId)}
                    </button>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
              </>
            )}
            <BreadcrumbItem>
              <BreadcrumbPage>{todo.title}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      {/* Content area */}
      <div className="flex min-h-0 flex-1">
        {/* Center panel */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Title */}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={handleTitleBlur}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="w-full border-none bg-transparent text-2xl font-bold outline-none placeholder:text-muted-foreground"
            placeholder="Task title..."
          />

          {/* Labels display */}
          {todo.todoLabels.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {todo.todoLabels.map(({ label }) => (
                <LabelBadge key={label.id} label={label} />
              ))}
            </div>
          )}

          {/* Description */}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={handleDescriptionBlur}
            className="mt-4 min-h-[200px] w-full resize-none border-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
            placeholder="Add a description..."
          />
        </div>

        {/* Right properties panel */}
        <div className="w-72 shrink-0 overflow-y-auto border-l">
          <div className="flex flex-col gap-4 p-4">
            {/* Status */}
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Status
              </span>
              <div className="mt-1">
                <StatusPicker status={todo.status} onChange={handleStatusChange} />
              </div>
            </div>

            {/* Estimate */}
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Estimate
              </span>
              <div className="mt-1">
                <EstimatePicker value={todo.estimateMinutes} onChange={handleEstimateChange} />
              </div>
            </div>

            {/* Labels */}
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Labels
              </span>
              <div className="mt-1">
                <LabelPicker
                  todoId={todoId}
                  currentLabels={todo.todoLabels}
                  onUpdate={refresh}
                />
              </div>
            </div>

            {/* Cycle */}
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Cycle
              </span>
              <div className="mt-1 px-2 py-1.5 text-sm">
                {todo.cycleId ? formatCycleDate(todo.cycleId) : "No cycle"}
              </div>
            </div>

            <Separator />

            {/* Time Tracked */}
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Time Tracked
              </span>
              <div className="mt-1">
                <TimeEntryList
                  todoId={todoId}
                  timeEntries={todo.timeEntries}
                  onUpdate={refresh}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
