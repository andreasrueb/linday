import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef } from "react";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { useAtomSet } from "@effect/atom-react";
import { useBacklog } from "@/atoms/backlog";
import { commandsFn } from "@/atoms/data";
import { dropAfter } from "@/lib/backlogView";

/** The droppable id of the backlog drawer, and of the backlog list when it is not grouped. */
export const BACKLOG_DROPPABLE = "backlog";

type DropHandler = (result: DropResult) => void;

const HandlerContext = createContext<{ current: DropHandler | null }>({ current: null });

/**
 * One drag context for the backlog drawer and the board of the current view,
 * so a task can be dragged between them. Reordering inside the drawer is
 * handled here, against the tasks it shows; every other drop goes to the
 * view's handler (`useDropHandler`).
 */
export function BoardDnd({ children }: { children: ReactNode }) {
  const viewHandler = useRef<DropHandler | null>(null);
  const { visible, view } = useBacklog();
  const runCommands = useAtomSet(commandsFn);

  const onDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId: taskId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;
      if (source.droppableId === BACKLOG_DROPPABLE && destination.droppableId === BACKLOG_DROPPABLE) {
        // A sorted backlog has no place to drop into: the task goes back where the sort puts it.
        if (view.sort === "manual") {
          runCommands([{ _tag: "ReorderTask", taskId, afterTaskId: dropAfter(visible, taskId, destination.index) }]);
        }
        return;
      }
      viewHandler.current?.(result);
    },
    [visible, view.sort, runCommands],
  );

  return (
    <HandlerContext value={viewHandler}>
      <DragDropContext onDragEnd={onDragEnd}>{children}</DragDropContext>
    </HandlerContext>
  );
}

/** Makes `handler` receive the drops of the current view, to or from the backlog drawer included. */
export function useDropHandler(handler: DropHandler) {
  const ref = useContext(HandlerContext);
  useEffect(() => {
    ref.current = handler;
    return () => {
      if (ref.current === handler) ref.current = null;
    };
  }, [ref, handler]);
}
