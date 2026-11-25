import { useState } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { useAtomSet } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Maximize2, Plus } from "lucide-react";
import { useBacklog } from "@/atoms/backlog";
import { createTaskFn } from "@/atoms/data";
import { BacklogContextMenu } from "@/components/backlog/BacklogContextMenu";
import { BacklogFilterBar, BacklogNoMatch } from "@/components/backlog/BacklogFilterBar";
import { Highlighted } from "@/components/backlog/Highlighted";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";
import { useWorkdayMinutes } from "@/atoms/schedule";
import { formatEstimate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BACKLOG_DROPPABLE } from "./BoardDnd";

/** The backlog beside the current view: drag a task onto a board to plan it, or back here to unplan it. */
export function BacklogDrawer() {
  const navigate = useNavigate();
  const { all, visible: tasks, keys, query } = useBacklog();
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const [createOpen, setCreateOpen] = useState(false);
  const workdayMinutes = useWorkdayMinutes();

  return (
    <aside aria-label="Backlog" className="flex w-72 shrink-0 flex-col border-l bg-sidebar">
      {/* One row: the top bar button already names the drawer and counts the backlog. */}
      <div className="flex items-center gap-1 border-b px-2 py-2">
        <BacklogFilterBar count placeholder="Search backlog" side="left" className="flex-1" />
        <Link
          to="/backlog"
          aria-label="Open the backlog list"
          title="Open as a list, grouped by label"
          className="rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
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
            {all.length === 0 && !snapshot.isDraggingOver && (
              <p className="px-2 py-6 text-center text-[12px] text-muted-foreground">
                Nothing in the backlog. Drop a task here to unplan it.
              </p>
            )}
            {all.length > 0 && tasks.length === 0 && !snapshot.isDraggingOver && <BacklogNoMatch className="py-6" />}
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
                            <Highlighted text={keys.get(task.id)!} query={query} />
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">
                          <Highlighted text={task.title} query={query} />
                        </span>
                        {task.estimateMinutes !== null && (
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatEstimate(task.estimateMinutes, workdayMinutes)}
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
