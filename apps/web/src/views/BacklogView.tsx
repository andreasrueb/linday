import { useMemo, useCallback, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useAtomSet } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Command } from "@linday/shared";
import { useBacklog } from "@/atoms/backlog";
import { commandsFn, createTaskFn } from "@/atoms/data";
import type { TaskSummary } from "@/data/Reads";
import { dropAfter, filterCount, groupByLabel, NO_LABEL } from "@/lib/backlogView";
import { cn } from "@/lib/utils";

import { BACKLOG_DROPPABLE, useDropHandler } from "@/components/layout/BoardDnd";
import { BacklogRow } from "@/components/backlog/BacklogRow";
import { BacklogGroupHeader } from "@/components/backlog/BacklogGroupHeader";
import { BacklogContextMenu } from "@/components/backlog/BacklogContextMenu";
import { BacklogCount, BacklogFilterBar, BacklogNoMatch } from "@/components/backlog/BacklogFilterBar";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";

type Task = TaskSummary;

export function BacklogView() {
  const { result, all, visible: tasks, view, query } = useBacklog();
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const runCommands = useAtomSet(commandsFn);

  // UI state
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createForLabelId, setCreateForLabelId] = useState<string | null>(null);

  // By first label; the empty "no label" group stays as a drop target unless a search or filter hides tasks.
  const narrowed = query.trim() !== "" || filterCount(view) > 0;
  const groups = useMemo(() => groupByLabel(tasks, !narrowed), [tasks, narrowed]);

  const toggleCollapse = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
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

  // Drops between the label groups. The flat list is the drawer's droppable, which `BoardDnd` reorders.
  const handleDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId: taskId } = result;
      if (!destination) return;

      const task = tasks.find((t) => t.id === taskId);
      const target = groups.find((g) => g.id === destination.droppableId);
      if (!task || !target) return;

      const commands: Command[] = [];
      // A sorted backlog has no place to drop into; the label of the group still applies.
      if (view.sort === "manual") {
        commands.push({ _tag: "ReorderTask", taskId, afterTaskId: dropAfter(target.tasks, taskId, destination.index) });
      }
      if (source.droppableId !== target.id) {
        // Moving between groups also moves the task to the target's label.
        const fromLabelId = source.droppableId === NO_LABEL ? null : source.droppableId;
        const kept = task.labels.map((label) => label.id).filter((id) => id !== fromLabelId && id !== target.label?.id);
        commands.push({ _tag: "SetLabels", taskId, labelIds: target.label ? [target.label.id, ...kept] : kept });
      }
      if (commands.length > 0) runCommands(commands);
    },
    [tasks, groups, view.sort, runCommands],
  );
  useDropHandler(handleDragEnd);

  if (AsyncResult.isInitial(result)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  const rows = (droppableId: string, shown: ReadonlyArray<Task>) => (
    <Droppable droppableId={droppableId}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.droppableProps}
          className={cn("min-h-[2px]", snapshot.isDraggingOver && "bg-accent/30")}
        >
          {shown.map((task, index) => (
            <Draggable key={task.id} draggableId={task.id} index={index}>
              {(dragProvided, dragSnapshot) => (
                <div
                  ref={dragProvided.innerRef}
                  {...dragProvided.draggableProps}
                  {...dragProvided.dragHandleProps}
                  className={cn(dragSnapshot.isDragging && "opacity-80")}
                >
                  <BacklogContextMenu task={task}>
                    <BacklogRow task={task} query={query} onClick={() => handleRowClick(task)} />
                  </BacklogContextMenu>
                </div>
              )}
            </Draggable>
          ))}
          {provided.placeholder}
        </div>
      )}
    </Droppable>
  );

  return (
    <>
      <div className="flex h-full flex-col">
        {/* Top toolbar */}
        <div className="flex items-center gap-3 border-b px-4 py-2">
          <div className="flex shrink-0 items-center gap-2">
            <h1 className="text-[13px] font-semibold text-foreground">
              Backlog
            </h1>
            <BacklogCount />
          </div>
          <BacklogFilterBar grouping viewLabel="View" className="ml-auto w-full max-w-80" />
        </div>

        <div className="flex-1 overflow-y-auto">
          {view.grouped
            ? groups.map((group) => {
                const isCollapsed = collapsedGroups.has(group.id);
                return (
                  <div key={group.id}>
                    <BacklogGroupHeader
                      label={group.label}
                      count={group.tasks.length}
                      collapsed={isCollapsed}
                      onToggle={() => toggleCollapse(group.id)}
                      onAdd={() => handleOpenCreateDialog(group.label?.id ?? null)}
                    />
                    {!isCollapsed && rows(group.id, group.tasks)}
                  </div>
                );
              })
            : rows(BACKLOG_DROPPABLE, tasks)}

          {all.length === 0 && (
            <div className="flex h-48 items-center justify-center text-[13px] text-muted-foreground">
              No backlog items
            </div>
          )}
          {all.length > 0 && tasks.length === 0 && <BacklogNoMatch className="h-48 justify-center text-[13px]" />}
        </div>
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
