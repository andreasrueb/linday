import { useMemo, useCallback, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import { useTodos } from "@/hooks/useTodos";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";
import type { Todo, TodoStatus, Label } from "@/lib/types";

import { BacklogRow } from "@/components/backlog/BacklogRow";
import { BacklogGroupHeader } from "@/components/backlog/BacklogGroupHeader";
import { BacklogContextMenu } from "@/components/backlog/BacklogContextMenu";
import { CreateTodoDialog } from "@/components/todo/CreateTodoDialog";

const NO_LABEL_DROPPABLE = "__no_label__";

/** Generate position value for inserting at a given index in a list. */
function calcPosition(items: Todo[], destIndex: number): number {
  if (items.length === 0) return 1000;
  if (destIndex <= 0) return items[0]!.position - 1000;
  if (destIndex >= items.length)
    return items[items.length - 1]!.position + 1000;
  return (items[destIndex - 1]!.position + items[destIndex]!.position) / 2;
}

interface LabelGroup {
  label: Label | null;
  droppableId: string;
  todos: Todo[];
}

export function BacklogView() {
  const { todos, loading, refresh, setTodos } = useTodos({ backlog: true });

  // UI state
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createForLabelId, setCreateForLabelId] = useState<string | null>(null);

  // Group todos by their first label
  const groups: LabelGroup[] = useMemo(() => {
    const noLabel: Todo[] = [];
    const byLabelId = new Map<string, { label: Label; todos: Todo[] }>();

    for (const todo of todos) {
      if (todo.todoLabels.length === 0) {
        noLabel.push(todo);
      } else {
        // Group by first label
        const firstLabel = todo.todoLabels[0]!.label;
        const existing = byLabelId.get(firstLabel.id);
        if (existing) {
          existing.todos.push(todo);
        } else {
          byLabelId.set(firstLabel.id, { label: firstLabel, todos: [todo] });
        }
      }
    }

    // Sort within each group by position
    noLabel.sort((a, b) => a.position - b.position);
    for (const group of byLabelId.values()) {
      group.todos.sort((a, b) => a.position - b.position);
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
        todos: noLabel,
      },
    ];

    for (const group of sortedLabelGroups) {
      result.push({
        label: group.label,
        droppableId: group.label.id,
        todos: group.todos,
      });
    }

    return result;
  }, [todos]);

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
    (todo: Todo) => {
      navigate({ to: "/todo/$id", params: { id: todo.id } });
    },
    [navigate],
  );

  const handleOpenCreateDialog = useCallback((labelId: string | null) => {
    setCreateForLabelId(labelId);
    setCreateDialogOpen(true);
  }, []);

  const handleCreateTodo = useCallback(
    async (data: {
      title: string;
      description?: string;
      status?: TodoStatus;
      estimateMinutes?: number;
    }) => {
      const position =
        todos.length > 0
          ? todos[todos.length - 1]!.position + 1000
          : 1000;

      const created = await db.todos.create({
        title: data.title,
        description: data.description,
        estimateMinutes: data.estimateMinutes,
        position,
      });

      // If created from a label group, auto-assign that label
      if (createForLabelId) {
        await db.todos.addLabel(created.id, createForLabelId);
      }

      refresh();
    },
    [todos, createForLabelId, refresh],
  );

  const handleDragEnd = useCallback(
    async (result: DropResult) => {
      const { source, destination, draggableId } = result;

      if (!destination) return;
      if (
        source.droppableId === destination.droppableId &&
        source.index === destination.index
      ) {
        return;
      }

      const todoId = draggableId;
      const todo = todos.find((t) => t.id === todoId);
      if (!todo) return;

      const targetDroppable = destination.droppableId;
      const destIndex = destination.index;

      // Get destination group items (excluding the dragged item)
      const destGroup = groups.find((g) => g.droppableId === targetDroppable);
      const destItems = (destGroup?.todos ?? []).filter(
        (t) => t.id !== todoId,
      );

      const position = calcPosition(destItems, destIndex);

      // Update position optimistically
      setTodos((prev) =>
        prev.map((t) => {
          if (t.id !== todoId) return t;
          return { ...t, position };
        }),
      );

      try {
        // Update position
        await db.todos.update(todoId, { position });

        // If moving between different groups, update labels
        if (source.droppableId !== targetDroppable) {
          const sourceLabel = source.droppableId === NO_LABEL_DROPPABLE
            ? null
            : source.droppableId;
          const targetLabel = targetDroppable === NO_LABEL_DROPPABLE
            ? null
            : targetDroppable;

          // Remove source label (if it had one)
          if (sourceLabel) {
            await db.todos.removeLabel(todoId, sourceLabel);
          }

          // Add target label (if moving to a label group)
          if (targetLabel) {
            await db.todos.addLabel(todoId, targetLabel);
          }
        }
      } finally {
        refresh();
      }
    },
    [todos, groups, setTodos, refresh],
  );

  if (loading) {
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
              {todos.length}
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
                    count={group.todos.length}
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
                          {group.todos.map((todo, index) => (
                            <Draggable
                              key={todo.id}
                              draggableId={todo.id}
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
                                  <BacklogContextMenu
                                    todo={todo}
                                    onUpdate={refresh}
                                  >
                                    <BacklogRow
                                      todo={todo}
                                      onClick={() => handleRowClick(todo)}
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
            {groups.every((g) => g.todos.length === 0) && (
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
