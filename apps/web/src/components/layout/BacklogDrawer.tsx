import { useState } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link, useNavigate } from "@tanstack/react-router";
import { Maximize2, Plus } from "lucide-react";
import { backlogAtom, createTaskFn } from "@/atoms/data";
import { linearKeysAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import { BacklogContextMenu } from "@/components/backlog/BacklogContextMenu";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";
import { formatEstimate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BACKLOG_DROPPABLE } from "./BoardDnd";

const NO_KEYS: ReadonlyMap<string, string> = new Map();

/** The backlog beside the current view: drag a task onto a board to plan it, or back here to unplan it. */
export function BacklogDrawer() {
  const today = useToday();
  const navigate = useNavigate();
  const tasks = AsyncResult.getOrElse(useAtomValue(backlogAtom(today)), () => []);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <aside aria-label="Backlog" className="flex w-72 shrink-0 flex-col border-l bg-sidebar">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="text-[13px] font-medium">Backlog</h2>
        <span className="text-[11px] tabular-nums text-muted-foreground">{tasks.length}</span>
        <Link
          to="/backlog"
          aria-label="Open the backlog list"
          title="Open as a list, grouped by label"
          className="ml-auto rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <Maximize2 className="size-3.5" />
        </Link>
        <button
          onClick={() => setCreateOpen(true)}
          aria-label="Add task"
          className="rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <Plus className="size-4" />
        </button>
      </div>

      <Droppable droppableId={BACKLOG_DROPPABLE}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={cn("min-h-0 flex-1 overflow-y-auto p-2", snapshot.isDraggingOver && "bg-accent/30")}
          >
            {tasks.length === 0 && !snapshot.isDraggingOver && (
              <p className="px-2 py-6 text-center text-[12px] text-muted-foreground">
                Nothing in the backlog. Drop a task here to unplan it.
              </p>
            )}
            {tasks.map((task, index) => (
              <Draggable key={task.id} draggableId={task.id} index={index}>
                {(dragProvided, dragSnapshot) => (
                  <div
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    {...dragProvided.dragHandleProps}
                    className="pb-1"
                  >
                    <BacklogContextMenu task={task}>
                      <div
                        onClick={() => navigate({ to: "/todo/$id", params: { id: task.id } })}
                        className={cn(
                          "flex cursor-pointer items-baseline gap-2 rounded-md border bg-card px-2 py-1.5 text-[12px] hover:border-foreground/20",
                          dragSnapshot.isDragging && "shadow-md",
                        )}
                      >
                        {keys.get(task.id) !== undefined && (
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {keys.get(task.id)}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{task.title}</span>
                        {task.estimateMinutes !== null && (
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatEstimate(task.estimateMinutes)}
                          </span>
                        )}
                      </div>
                    </BacklogContextMenu>
                  </div>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>

      <CreateTodoDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSubmit={async (data) => {
          await createTask(data);
        }}
      />
    </aside>
  );
}
