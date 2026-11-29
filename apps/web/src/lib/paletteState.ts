/**
 * The command palette's state machine: which page it shows, the typed query,
 * the selected row, the notice in its footer and the row armed for a second
 * Enter. `paletteUpdate` is pure; the component builds the rows and carries out
 * the intent it returns (close, or run the selected row).
 */

import * as Schema from "effect/Schema";
import { refusalText } from "./refusals";

/** How the palette was opened: on the search (⌘K) or on the title of a new task (C). */
export const PaletteOpened = Schema.Literals(["search", "create"]);
export type PaletteOpened = typeof PaletteOpened.Type;

/** What the palette shows: the search, the title of a new task, a task's actions, or one action's choices. */
export const PalettePage = Schema.Union([
  Schema.TaggedStruct("root", {}),
  Schema.TaggedStruct("create", {}),
  Schema.Struct({ _tag: Schema.Literals(["task", "plan", "estimate", "label", "time"]), taskId: Schema.String }),
]);
export type PalettePage = typeof PalettePage.Type;

export const PaletteNotice = Schema.Struct({ text: Schema.String, bad: Schema.Boolean });
export type PaletteNotice = typeof PaletteNotice.Type;

/** The palette's state, kept in its Model, which `paletteUpdate` steps. */
export const PaletteState = Schema.Struct({
  opened: PaletteOpened,
  page: PalettePage,
  query: Schema.String,
  selected: Schema.Number,
  notice: Schema.NullOr(PaletteNotice),
  /** The row waiting for a second Enter before it deletes. */
  armed: Schema.NullOr(Schema.String),
  /** A task is being created: rows do not run until it is done, or a second Enter would create it twice. */
  creating: Schema.Boolean,
});
export type PaletteState = typeof PaletteState.Type;

export interface PaletteModifiers {
  readonly meta: boolean;
  readonly shift: boolean;
}

/** What the keyboard handler needs of a row: the page Tab opens, if any. */
export interface PaletteRowLike {
  readonly more?: PalettePage;
}

export type PaletteEvent =
  | { readonly _tag: "Typed"; readonly query: string }
  | { readonly _tag: "Hovered"; readonly index: number; readonly rows: number }
  | { readonly _tag: "Navigated"; readonly page: PalettePage }
  | { readonly _tag: "Back" }
  | { readonly _tag: "Armed"; readonly rowId: string }
  /** A task is being created. */
  | { readonly _tag: "Creating" }
  /** A write went through. */
  | { readonly _tag: "Succeeded" }
  /** A write was refused, with the rejection's tag if it had one. */
  | { readonly _tag: "Failed"; readonly reason: string | undefined }
  /** A task was created and the palette stays open for the next one. */
  | { readonly _tag: "Created"; readonly title: string; readonly planned: boolean }
  | {
      readonly _tag: "Key";
      readonly key: string;
      readonly modifiers: PaletteModifiers;
      readonly composing: boolean;
      readonly rows: ReadonlyArray<PaletteRowLike>;
    };

export type PaletteIntent =
  /** Nothing more to do; a key was used, so its default is prevented. */
  | { readonly _tag: "None" }
  /** A key the palette does not use: let it through. */
  | { readonly _tag: "Ignored" }
  | { readonly _tag: "Close" }
  | { readonly _tag: "Run"; readonly index: number; readonly modifiers: PaletteModifiers };

export interface PaletteUpdate {
  readonly state: PaletteState;
  readonly intent: PaletteIntent;
}

export const initialPalette = (opened: PaletteOpened): PaletteState => ({
  opened,
  page: { _tag: opened === "create" ? "create" : "root" },
  query: "",
  selected: 0,
  notice: null,
  armed: null,
  creating: false,
});

/** The selected row, kept within the rows shown; -1 when there are none. */
export const selectedIndex = (state: PaletteState, rows: number): number => Math.min(state.selected, rows - 1);

/** Whether Escape closes the palette rather than going back a page. */
export const closesOnEscape = (state: PaletteState): boolean =>
  state.page._tag === "root" || (state.page._tag === "create" && state.opened === "create");

const none: PaletteIntent = { _tag: "None" };

const navigate = (state: PaletteState, page: PalettePage): PaletteState => ({
  ...state,
  page,
  query: "",
  selected: 0,
  notice: null,
  armed: null,
});

const back = (state: PaletteState): PaletteUpdate => {
  const { page } = state;
  if (page._tag === "root" || closesOnEscape(state)) return { state, intent: { _tag: "Close" } };
  if (page._tag === "task" || page._tag === "create") return { state: navigate(state, { _tag: "root" }), intent: none };
  return { state: navigate(state, { _tag: "task", taskId: page.taskId }), intent: none };
};

const select = (state: PaletteState, selected: number): PaletteState => ({ ...state, selected, armed: null });

const onKey = (state: PaletteState, event: Extract<PaletteEvent, { _tag: "Key" }>): PaletteUpdate => {
  if (event.composing) return { state, intent: { _tag: "Ignored" } };
  const count = event.rows.length;
  const index = selectedIndex(state, count);
  switch (event.key) {
    case "ArrowDown":
      return { state: select(state, count === 0 ? 0 : (index + 1) % count), intent: none };
    case "ArrowUp":
      return { state: select(state, count === 0 ? 0 : (index - 1 + count) % count), intent: none };
    case "Enter":
      return { state, intent: count === 0 ? none : { _tag: "Run", index, modifiers: event.modifiers } };
    case "Tab": {
      const more = event.rows[index]?.more;
      return { state: event.modifiers.shift || more === undefined ? state : navigate(state, more), intent: none };
    }
    case "Escape":
      return back(state);
    case "Backspace":
      return state.query === "" && state.page._tag !== "root" ? back(state) : { state, intent: { _tag: "Ignored" } };
    default:
      return { state, intent: { _tag: "Ignored" } };
  }
};

export const paletteUpdate = (state: PaletteState, event: PaletteEvent): PaletteUpdate => {
  switch (event._tag) {
    case "Typed":
      return { state: { ...state, query: event.query, selected: 0, notice: null, armed: null }, intent: none };
    case "Hovered":
      // Moving the mouse over the row already selected keeps it armed.
      return {
        state: event.index === selectedIndex(state, event.rows) ? state : select(state, event.index),
        intent: none,
      };
    case "Navigated":
      return { state: navigate(state, event.page), intent: none };
    case "Back":
      return back(state);
    case "Armed":
      return { state: { ...state, armed: event.rowId }, intent: none };
    case "Creating":
      return { state: { ...state, creating: true }, intent: none };
    case "Succeeded":
      return { state: { ...state, notice: null, creating: false }, intent: none };
    case "Failed":
      return {
        state: {
          ...state,
          creating: false,
          notice: { text: refusalText(event.reason, "That did not work."), bad: true },
        },
        intent: none,
      };
    case "Created":
      return {
        state: {
          ...state,
          query: "",
          selected: 0,
          creating: false,
          notice: { text: `${event.planned ? "Planned for today" : "Added to the backlog"}: ${event.title}`, bad: false },
        },
        intent: none,
      };
    case "Key":
      return onKey(state, event);
  }
};

export interface ShortcutKey {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * What a key pressed anywhere in the app does to the palette: ⌘K (or Ctrl+K)
 * toggles it, a bare C opens it on a new task's title. `typingOrOverlay` says
 * whether the key is being typed into a field or a dialog or menu is open,
 * where C is left alone; it is only asked for a bare C.
 */
export const paletteShortcut = (event: ShortcutKey, typingOrOverlay: () => boolean): "toggle" | "create" | null => {
  const key = event.key.toLowerCase();
  if (key === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) return "toggle";
  if (key !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  return typingOrOverlay() ? null : "create";
};
