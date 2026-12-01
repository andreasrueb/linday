import type { BoardColumn, Command } from "@linday/shared";
import type { TaskSummary } from "@/data/Reads";
import { type BacklogSort, dropAfter, type LabelGroup, NO_LABEL } from "@/lib/backlogView";
import type { Card } from "@/lib/cards";
import { type DragState, gapIn } from "@/lib/dragState";

/** The drag type every task carries, with its id. */
export const TASK_TYPE = "application/x-linday-task";
/** The drag type of the day whose board a task is dragged from; a backlog row has none. */
export const FROM_DAY_TYPE = "application/x-linday-day";

/** The dragged task and the day whose board it comes from (`null` from the backlog), read from a drop's data. */
export const dragData = (data: Readonly<Record<string, string>>) => ({
  taskId: data[TASK_TYPE] ?? "",
  from: data[FROM_DAY_TYPE] ?? null,
});

/** Where a drop on a board landed: on a card (above or below its middle), or on a column's free space. */
export type DropTarget =
  | { readonly _tag: "Card"; readonly taskId: string; readonly lowerHalf: boolean }
  | { readonly _tag: "Column"; readonly column: BoardColumn };

/** Whether `taskId` already sits right after `afterTaskId` in `ids`, so a drop there changes nothing. */
const sitsAfter = (ids: ReadonlyArray<string>, taskId: string, afterTaskId: string | null): boolean => {
  const at = ids.indexOf(taskId);
  return at >= 0 && (ids[at - 1] ?? null) === afterTaskId;
};

/** The commands that move `card` into `to`, after `afterTaskId` on `day`. */
const moveCard = (card: Card, to: BoardColumn, day: string, afterTaskId: string | null): Command[] => {
  const { task } = card.item;
  const commands: Command[] = [];
  if (to !== card.column) {
    if (to === "inProgress") {
      if (task.status === "done") commands.push({ _tag: "Reopen", taskId: task.id });
      commands.push({ _tag: "Start", taskId: task.id });
    } else if (to === "todo") {
      if (task.runningSinceMs !== null) commands.push({ _tag: "Pause", taskId: task.id });
      if (task.status === "done") commands.push({ _tag: "Reopen", taskId: task.id });
    } else if (task.status !== "done") {
      commands.push({ _tag: "Finish", taskId: task.id });
    }
  }
  commands.push({ _tag: "Reorder", taskId: task.id, day, placement: { afterTaskId } });
  return commands;
};

/**
 * The commands a drop of `taskId` on `day`'s board issues: from the backlog
 * (`from` null) it is planned, and started or finished by its column; from
 * this board it changes column and place. A drop that changes nothing, or
 * comes from another day's board, issues none.
 */
export const commandsForDrop = (
  cards: ReadonlyArray<Card>,
  taskId: string,
  from: string | null,
  target: DropTarget,
  day: string,
): ReadonlyArray<Command> => {
  if (target._tag === "Card" && target.taskId === taskId) return [];
  const to = target._tag === "Column" ? target.column : cards.find((c) => c.item.task.id === target.taskId)?.column;
  if (to === undefined) return [];

  // Cards come in board order, so each column keeps it.
  const column = cards.filter((c) => c.column === to).map((c) => c.item.task.id);
  const afterTaskId = dropAfter(column, taskId, target._tag === "Column" ? null : target);

  if (from === null) {
    const commands: Command[] = [{ _tag: "Plan", taskId, day, placement: { afterTaskId } }];
    if (to === "inProgress") commands.push({ _tag: "Start", taskId });
    if (to === "done") commands.push({ _tag: "Finish", taskId });
    return commands;
  }
  const card = cards.find((c) => c.item.task.id === taskId);
  if (from !== day || card === undefined) return [];
  if (sitsAfter(column, taskId, afterTaskId)) return [];
  return moveCard(card, to, day, afterTaskId);
};

/** What a drop on a day's board does. */
export type BoardDrop =
  | { readonly _tag: "Move"; readonly commands: ReadonlyArray<Command> }
  /** It starts work on another day's board: that starts now, on today, so it waits for the user's yes. */
  | { readonly _tag: "ConfirmStart"; readonly commands: ReadonlyArray<Command> }
  | { readonly _tag: "Nothing" };

/**
 * What a drop on `day`'s board does (`commandsForDrop`): a drop that starts
 * the task (into In Progress from elsewhere) on a board other than today's
 * asks first, since the timer starts now and the task moves to today's board.
 */
export const boardDrop = (
  cards: ReadonlyArray<Card>,
  taskId: string,
  from: string | null,
  target: DropTarget,
  day: string,
  today: string,
): BoardDrop => {
  const commands = commandsForDrop(cards, taskId, from, target, day);
  if (commands.length === 0) return { _tag: "Nothing" };
  const starts = commands.some((command) => command._tag === "Start");
  return starts && day !== today ? { _tag: "ConfirmStart", commands } : { _tag: "Move", commands };
};

/** Where a drop on a planning day landed: on a card (above or below its middle), or on the day's free space. */
export type DayTarget =
  | { readonly _tag: "Card"; readonly taskId: string; readonly lowerHalf: boolean }
  | { readonly _tag: "Day" };

/**
 * The command a drop of `taskId` on the planning day `to` issues: from the
 * backlog (`from` null) it is planned, within its day reordered, from another
 * day rescheduled, each placed after the card above the drop point. `ids` are
 * each day's tasks in board order. A drop where the task already is issues
 * none.
 */
export const planningDrop = (
  ids: ReadonlyMap<string, ReadonlyArray<string>>,
  taskId: string,
  from: string | null,
  to: string,
  target: DayTarget,
): Command | null => {
  if (target._tag === "Card" && target.taskId === taskId) return null;
  const day = ids.get(to) ?? [];
  const placement = { afterTaskId: dropAfter(day, taskId, target._tag === "Day" ? null : target) };
  if (from === null) return { _tag: "Plan", taskId, day: to, placement };
  if (from !== to) return { _tag: "Reschedule", taskId, from, to, placement };
  if (sitsAfter(day, taskId, placement.afterTaskId)) return null;
  return { _tag: "Reorder", taskId, day: to, placement };
};

/** Where a drop on the backlog drawer landed: on a row (above or below its middle), or below the rows. */
export type DrawerTarget =
  | { readonly _tag: "Row"; readonly taskId: string; readonly lowerHalf: boolean }
  | { readonly _tag: "End" };

/** What a drop on the backlog drawer does. */
export type DrawerDrop =
  /** Dragged from `day`'s board or planning column: off that day's plan. */
  | { readonly _tag: "Unplan"; readonly day: string }
  /** Dragged within the drawer: placed after `afterTaskId` in the backlog's manual order. */
  | { readonly _tag: "Reorder"; readonly afterTaskId: string | null }
  | { readonly _tag: "Nothing" };

/**
 * What a drop of `taskId` on the drawer does. From a board (`from` a day) the
 * task leaves that day's plan, wherever it lands. Within the drawer it goes
 * below the shown task above the drop point (`dropAfter`), so a reorder while
 * searching lands after the visible task above; a sorted backlog has no place
 * to drop into, and a drop where the task already is changes nothing.
 */
export const drawerDrop = (
  shown: ReadonlyArray<TaskSummary>,
  taskId: string,
  from: string | null,
  target: DrawerTarget,
  sort: BacklogSort,
): DrawerDrop => {
  if (from !== null) return { _tag: "Unplan", day: from };
  if (sort !== "manual" || (target._tag === "Row" && target.taskId === taskId)) return { _tag: "Nothing" };
  const ids = shown.map((task) => task.id);
  const afterTaskId = dropAfter(ids, taskId, target._tag === "End" ? null : target);
  if (sitsAfter(ids, taskId, afterTaskId)) return { _tag: "Nothing" };
  return { _tag: "Reorder", afterTaskId };
};

/** The list the drawer's drag state names. */
export const DRAWER_LIST = "backlog";

/**
 * Where the drawer opens a gap for a drag over its `shown` tasks: only for a
 * row dragged within it in manual order (and after its drop, until it shows
 * there), since a card from a board leaves its day wherever it lands, and a
 * sorted backlog puts a row where the sort says.
 */
export const drawerGap = (drag: DragState, shown: ReadonlyArray<TaskSummary>, sort: BacklogSort): number | null =>
  drag.landing === null && (drag.source === null || sort !== "manual")
    ? null
    : gapIn(
        drag,
        DRAWER_LIST,
        shown.map((task) => task.id),
      );

/** Where a drop on the backlog list landed: on a row of a group (above or below its middle), or on a group's free space. */
export type ListTarget =
  | { readonly _tag: "Row"; readonly groupId: string; readonly taskId: string; readonly lowerHalf: boolean }
  | { readonly _tag: "Group"; readonly groupId: string };

/**
 * Where `group` of the backlog list opens a gap: in manual order only, since a
 * sorted backlog puts a row where the sort says.
 */
export const listGap = (drag: DragState, group: LabelGroup, sort: BacklogSort): number | null =>
  sort !== "manual"
    ? null
    : gapIn(
        drag,
        group.id,
        group.tasks.map((task) => task.id),
      );

/**
 * The commands a drop of `taskId` within the backlog list issues. `groups` are
 * the groups as shown (the label groups, or one group of every shown task when
 * the list is not grouped). In manual order the task goes after the task shown
 * above the drop point in the target group; a sorted backlog has no place to
 * drop into. Moved into another label group, it takes that group's label in
 * place of the one it was grouped by, keeping its other labels. A drop where
 * the task already is issues none.
 */
export const listDrop = (
  groups: ReadonlyArray<LabelGroup>,
  taskId: string,
  target: ListTarget,
  sort: BacklogSort,
): ReadonlyArray<Command> => {
  const source = groups.find((group) => group.tasks.some((task) => task.id === taskId));
  const group = groups.find((candidate) => candidate.id === target.groupId);
  const task = source?.tasks.find((candidate) => candidate.id === taskId);
  if (source === undefined || group === undefined || task === undefined) return [];
  if (target._tag === "Row" && target.taskId === taskId) return [];
  const moved = source.id !== group.id;
  const commands: Command[] = [];
  if (sort === "manual") {
    const ids = group.tasks.map((candidate) => candidate.id);
    const afterTaskId = dropAfter(ids, taskId, target._tag === "Group" ? null : target);
    if (moved || !sitsAfter(ids, taskId, afterTaskId)) {
      commands.push({ _tag: "ReorderTask", taskId, afterTaskId });
    }
  }
  if (moved) {
    const fromLabelId = source.id === NO_LABEL ? null : source.id;
    const toLabelId = group.label?.id ?? null;
    const kept = task.labels.map((label) => label.id).filter((id) => id !== fromLabelId && id !== toLabelId);
    commands.push({ _tag: "SetLabels", taskId, labelIds: toLabelId === null ? kept : [toLabelId, ...kept] });
  }
  return commands;
};
