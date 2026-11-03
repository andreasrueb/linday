import { useMemo, useCallback, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Command, Label } from "@linday/shared";
import { backlogAtom, commandsFn, createTaskFn } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import type { TaskSummary } from "@/data/Reads";
import { cn } from "@/lib/utils";

import { BacklogRow } from "@/components/backlog/BacklogRow";
import { BacklogGroupHeader } from "@/components/backlog/BacklogGroupHeader";
import { BacklogContextMenu } from "@/components/backlog/BacklogContextMenu";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";

const NO_LABEL_DROPPABLE = "__no_label__";
const NO_TASKS: ReadonlyArray<TaskSummary> = [];

type Task = TaskSummary;

interface LabelGroup {
  label: Label | null;
  droppableId: string;
  tasks: Task[];
}

export function BacklogView() {
  const today = useToday();
  const result = useAtomValue(backlogAtom(today));
  const tasks = AsyncResult.getOrElse(result, () => NO_TASKS);
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const runCommands = useAtomSet(commandsFn);

  // UI state
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createForLabelId, setCreateForLabelId] = useState<string | null>(null);

  // Group tasks by their first label
  const groups: LabelGroup[] = useMemo(() => {
    const noLabel: Task[] = [];
    const byLabelId = new Map<string, { label: Label; tasks: Task[] }>();

    for (const task of tasks) {
      if (task.labels.length === 0) {
        noLabel.push(task);
      } else {
        // Group by first label
        const firstLabel = task.labels[0]!;
        const existing = byLabelId.get(firstLabel.id);
        if (existing) {
          existing.tasks.push(task);
        } else {
          byLabelId.set(firstLabel.id, { label: firstLabel, tasks: [task] });
        }
      }
    }

    // Sort within each group by position
    noLabel.sort((a, b) => a.position - b.position);
    for (const group of byLabelId.values()) {
      group.tasks.sort((a, b) => a.position - b.position);
    }

    // Sort label groups alphabetically by name
    const sortedLabelGroups = [...byLabelId.values()].sort((a, b) =>
      a.label.name.localeCompare(b.label.name),
    );

    // "No Label" first, then label groups alphabetically
    const result: LabelGroup[] = [
      {
        label: null,
        droppableId: NO_LABEL_DROPPABLE,
        tasks: noLabel,
      },
    ];

    for (const group of sortedLabelGroups) {
      result.push({
        label: group.label,
        droppableId: group.label.id,
        tasks: group.tasks,
      });
    }

    return result;
  }, [tasks]);

  const toggleCollapse = useCallback((droppableId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(droppableId)) {
        next.delete(droppableId);
      } else {
        next.add(droppableId);
      }
      return next;
    });
  }, []);

  const handleRowClick = useCallback(
    (task: Task) => {
      navigate({ to: "/todo/$id", params: { id: task.id } });
    },
    [navigate],
  );

  const handleOpenCreateDialog = useCallback((labelId: string | null) => {
    setCreateForLabelId(labelId);
    setCreateDialogOpen(true);
  }, []);

  const handleCreateTodo = useCallback(
    async (data: { title: string; description?: string; estimateMinutes?: number }) => {
      // Created from a label group: the task gets that label.
      await createTask({ ...data, labelId: createForLabelId ?? undefined });
    },
    [createForLabelId, createTask],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId } = result;

      if (!destination) return;
      if (
        source.droppableId === destination.droppableId &&
        source.index === destination.index
      ) {
        return;
      }

      const taskId = draggableId;
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      const targetDroppable = destination.droppableId;
      const destIndex = destination.index;

      // Get destination group items (excluding the dragged item)
      const destGroup = groups.find((g) => g.droppableId === targetDroppable);
      const destItems = (destGroup?.tasks ?? []).filter(
        (t) => t.id !== taskId,
      );

      const afterTaskId = destIndex > 0 ? (destItems[destIndex - 1]?.id ?? null) : null;
      const commands: Command[] = [{ _tag: "ReorderTask", taskId, afterTaskId }];
      if (source.droppableId !== targetDroppable) {
        // Moving between groups also moves the task to the target's label.
        const fromLabelId = source.droppableId === NO_LABEL_DROPPABLE ? null : source.droppableId;
        const toLabel: Label | null = targetDroppable === NO_LABEL_DROPPABLE ? null : (destGroup?.label ?? null);
        const kept = task.labels.map((label) => label.id).filter((id) => id !== fromLabelId && id !== toLabel?.id);
        commands.push({ _tag: "SetLabels", taskId, labelIds: toLabel ? [toLabel.id, ...kept] : kept });
      }
      runCommands(commands);
    },
    [tasks, groups, runCommands],
  );

  if (AsyncResult.isInitial(result)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  return (
    <>
      <div className="flex h-full flex-col">
        {/* Top toolbar */}
        <div className="flex items-center border-b px-4 py-2.5">
          <div className="flex items-center gap-2">
            <h1 className="text-[13px] font-semibold text-foreground">
              Backlog
            </h1>
            <span className="text-[11px] text-muted-foreground">
              {tasks.length}
            </span>
          </div>
        </div>

        {/* Grouped list */}
        <DragDropContext onDragEnd={handleDragEnd}>
          <div className="flex-1 overflow-y-auto">
            {groups.map((group) => {
              const isCollapsed = collapsedGroups.has(group.droppableId);

              return (
                <div key={group.droppableId}>
                  <BacklogGroupHeader
                    label={group.label}
                    count={group.tasks.length}
                    collapsed={isCollapsed}
                    onToggle={() => toggleCollapse(group.droppableId)}
                    onAdd={() => handleOpenCreateDialog(group.label?.id ?? null)}
                  />

                  {!isCollapsed && (
                    <Droppable droppableId={group.droppableId}>
                      {(provided, snapshot) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.droppableProps}
                          className={cn(
                            "min-h-[2px]",
                            snapshot.isDraggingOver && "bg-accent/30",
                          )}
                        >
                          {group.tasks.map((task, index) => (
                            <Draggable
                              key={task.id}
                              draggableId={task.id}
                              index={index}
                            >
                              {(dragProvided, dragSnapshot) => (
                                <div
                                  ref={dragProvided.innerRef}
                                  {...dragProvided.draggableProps}
                                  {...dragProvided.dragHandleProps}
                                  className={cn(
                                    dragSnapshot.isDragging && "opacity-80",
                                  )}
                                >
                                  <BacklogContextMenu task={task}>
                                    <BacklogRow
                                      task={task}
                                      onClick={() => handleRowClick(task)}
                                    />
                                  </BacklogContextMenu>
                                </div>
                              )}
                            </Draggable>
                          ))}
                          {provided.placeholder}
                        </div>
                      )}
                    </Droppable>
                  )}
                </div>
              );
            })}

            {/* Empty state */}
            {groups.every((g) => g.tasks.length === 0) && (
              <div className="flex h-48 items-center justify-center text-[13px] text-muted-foreground">
                No backlog items
              </div>
            )}
          </div>
        </DragDropContext>
      </div>

      {/* Create dialog (reused from Planning view) */}
      <CreateTodoDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onSubmit={handleCreateTodo}
      />
    </>
  );
}
