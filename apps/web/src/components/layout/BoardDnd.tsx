import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef } from "react";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { backlogAtom, commandsFn } from "@/atoms/data";
import { useToday } from "@/atoms/today";

/** The droppable id of the backlog drawer. */
export const BACKLOG_DROPPABLE = "backlog";

type DropHandler = (result: DropResult) => void;

const HandlerContext = createContext<{ current: DropHandler | null }>({ current: null });

/**
 * One drag context for the backlog drawer and the board of the current view,
 * so a task can be dragged between them. Reordering inside the drawer is
 * handled here; every other drop goes to the view's handler (`useDropHandler`).
 */
export function BoardDnd({ children }: { children: ReactNode }) {
  const viewHandler = useRef<DropHandler | null>(null);
  const today = useToday();
  const backlog = AsyncResult.getOrElse(useAtomValue(backlogAtom(today)), () => []);
  const runCommands = useAtomSet(commandsFn);

  const onDragEnd = useCallback(
    (result: DropResult) => {
      const { source, destination, draggableId: taskId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;
      if (source.droppableId === BACKLOG_DROPPABLE && destination.droppableId === BACKLOG_DROPPABLE) {
        const others = backlog.filter((task) => task.id !== taskId);
        const afterTaskId = destination.index > 0 ? (others[destination.index - 1]?.id ?? null) : null;
        runCommands([{ _tag: "ReorderTask", taskId, afterTaskId }]);
        return;
      }
      viewHandler.current?.(result);
    },
    [backlog, runCommands],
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
