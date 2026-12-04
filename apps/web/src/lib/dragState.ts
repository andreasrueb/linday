import * as Schema from "effect/Schema";

/**
 * Where a dragged task would land in a list (a board column, a planning day,
 * a backlog group): before the `index`-th task the list shows, or at its end
 * when `index` is the number of tasks shown.
 */
const DropSlot = Schema.Struct({ list: Schema.String, index: Schema.Number });
export type DropSlot = typeof DropSlot.Type;

/**
 * A drag as a component draws it over its lists: the list it is over, lit;
 * where the task would land there, where a gap opens; and the task dragged
 * from this component, dimmed while it is away. The slot stays when the drag
 * leaves, so its gap closes as smoothly as it opened. After a drop on the
 * gap, `landing` holds it until the list shows the task there: what the list
 * showed then, and the task.
 */
export const DragState = Schema.Struct({
  over: Schema.NullOr(Schema.String),
  slot: Schema.NullOr(DropSlot),
  source: Schema.NullOr(Schema.Struct({ taskId: Schema.String, list: Schema.String })),
  landing: Schema.NullOr(Schema.Struct({ taskId: Schema.String, list: Schema.String, ids: Schema.Array(Schema.String) })),
});
export type DragState = typeof DragState.Type;

export const NO_DRAG: DragState = { over: null, slot: null, source: null, landing: null };

/** `taskId` is dragged from `list`. */
export const dragStarted = (state: DragState, taskId: string, list: string): DragState => ({
  ...state,
  source: { taskId, list },
  landing: null,
});

/** The drag from this component ended, dropped or not. */
export const dragEnded = (state: DragState): DragState => (state.source === null ? state : { ...state, source: null });

/**
 * The lists changed, and `idsOf` gives what each shows now. A task dragged
 * from here that its list no longer shows was moved away: its element went
 * with it, so the browser's `dragend` never reaches the app, and the drag is
 * over. Left set, the task would stay faded wherever it shows up next.
 */
export const listsChanged = (state: DragState, idsOf: (list: string) => ReadonlyArray<string>): DragState =>
  state.source === null || idsOf(state.source.list).includes(state.source.taskId) ? state : { ...state, source: null };

/** The drag entered `list` outside its tasks: the task would land at its end, after its `length` tasks. */
export const enteredList = (state: DragState, list: string, length: number): DragState =>
  withSlot(state, { list, index: length });

/**
 * The drag entered the `index`-th task of `list`. Within the list the slot
 * stays until the drag moves over the task's halves; coming from elsewhere, it
 * starts before the task.
 */
export const enteredTask = (state: DragState, list: string, index: number): DragState =>
  state.slot?.list !== list
    ? withSlot(state, { list, index })
    : state.over === list && state.landing === null
      ? state
      : { ...state, over: list, landing: null };

/** The drag is over the `index`-th task of `list`: before it in its upper half, after it in its lower. */
export const overTask = (state: DragState, list: string, index: number, lowerHalf: boolean): DragState =>
  withSlot(state, { list, index: index + (lowerHalf ? 1 : 0) });

/** The drag left `list` (the next list it enters, entered in the same event, lights itself). */
export const leftList = (state: DragState, list: string): DragState => (state.over === list ? { ...state, over: null } : state);

/** The drop ended here without a move to wait for, or the move was refused: the gap goes at once. */
export const dropped = (state: DragState): DragState => ({ ...state, over: null, slot: null, landing: null });

/**
 * `taskId` was dropped here and moves to the slot, in the list `idsOf` gives
 * the tasks of. Where a gap shows, it holds, still, until the list shows the
 * move, so the tasks below do not jump up and back while it is written;
 * where none shows, it is `dropped`.
 */
export const droppedOnGap = (state: DragState, taskId: string, idsOf: (list: string) => ReadonlyArray<string>): DragState => {
  const list = state.slot?.list;
  if (list === undefined) return dropped(state);
  const ids = idsOf(list);
  return gapIn(state, list, ids) === null ? dropped(state) : { ...state, over: null, landing: { taskId, list, ids } };
};

/**
 * The task dropped here that its lists do not show in its new place yet:
 * hidden where it was, while its gap holds. `idsOf` gives what a list shows.
 */
export const pendingLanding = (state: DragState, idsOf: (list: string) => ReadonlyArray<string>): string | null =>
  state.landing !== null && sameIds(state.landing.ids, idsOf(state.landing.list)) ? state.landing.taskId : null;

/** Whether a gap slides open and closed: while a drag is about, not when a drop lands, as the task takes its place. */
export const animates = (state: DragState): boolean => state.slot !== null && state.landing === null;

const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => a.length === b.length && a.every((id, i) => id === b[i]);

/** Over `slot`'s list at `slot`: the same state when nothing moves, so a drag within a half changes nothing. */
const withSlot = (state: DragState, slot: DropSlot): DragState =>
  state.over === slot.list && state.slot?.list === slot.list && state.slot.index === slot.index
    ? state
    : { ...state, over: slot.list, slot, landing: null };

/**
 * Where a gap opens in `list`, which shows `ids`: at the slot while the drag is
 * over the list, unless the task dragged from it would land where it already
 * is, right before or after itself; after a drop, until the list changes.
 */
export const gapIn = (state: DragState, list: string, ids: ReadonlyArray<string>): number | null => {
  const { over, slot, source, landing } = state;
  if (slot === null || slot.list !== list) return null;
  if (landing !== null) {
    return landing.list === list && sameIds(landing.ids, ids) ? Math.min(slot.index, ids.length) : null;
  }
  if (over !== list) return null;
  const at = source !== null && source.list === list ? ids.indexOf(source.taskId) : -1;
  if (at >= 0 && (slot.index === at || slot.index === at + 1)) return null;
  return Math.min(slot.index, ids.length);
};
