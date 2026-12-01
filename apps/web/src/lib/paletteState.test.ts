import { expect, test } from "bun:test";
import {
  initialPalette,
  paletteShortcut,
  paletteUpdate,
  type PaletteEvent,
  type PaletteIntent,
  type PaletteRowLike,
  type PaletteState,
} from "./paletteState";

const plain = { meta: false, shift: false };
const key = (name: string, rows: ReadonlyArray<PaletteRowLike>, modifiers = plain, composing = false): PaletteEvent => ({
  _tag: "Key",
  key: name,
  modifiers,
  composing,
  rows,
});
const threeRows: ReadonlyArray<PaletteRowLike> = [{}, {}, {}];

/** Runs events in order and returns the final state and every intent. */
const run = (state: PaletteState, events: ReadonlyArray<PaletteEvent>) => {
  const intents: PaletteIntent[] = [];
  for (const event of events) {
    const next = paletteUpdate(state, event);
    state = next.state;
    intents.push(next.intent);
  }
  return { state, intents };
};

test("Escape steps back one page at a time: a choice, the task's actions, the search, then closes", () => {
  const onPlan: PaletteState = { ...initialPalette("search"), page: { _tag: "plan", taskId: "t1" }, query: "fri" };
  const { intents, state } = run(onPlan, [key("Escape", threeRows)]);
  expect(state).toEqual({ ...initialPalette("search"), page: { _tag: "task", taskId: "t1" } });
  expect(intents).toEqual([{ _tag: "None" }]);

  const rest = run(state, [key("Escape", threeRows), key("Escape", threeRows)]);
  expect(rest.state.page).toEqual({ _tag: "root" });
  expect(rest.intents).toEqual([{ _tag: "None" }, { _tag: "Close" }]);
});

test("the new task page closes on Escape when C opened it, and goes back to the search when reached from there", () => {
  expect(paletteUpdate(initialPalette("create"), { _tag: "Back" }).intent).toEqual({ _tag: "Close" });

  const fromSearch = run(initialPalette("search"), [{ _tag: "Navigated", page: { _tag: "create" } }, { _tag: "Back" }]);
  expect(fromSearch.state.page).toEqual({ _tag: "root" });
  expect(fromSearch.intents).toEqual([{ _tag: "None" }, { _tag: "None" }]);
});

test("Backspace goes back only when the field is empty, and never closes the search", () => {
  const typed: PaletteState = { ...initialPalette("search"), page: { _tag: "label", taskId: "t1" }, query: "bu" };
  expect(paletteUpdate(typed, key("Backspace", threeRows))).toEqual({ state: typed, intent: { _tag: "Ignored" } });

  const empty = { ...typed, query: "" };
  expect(paletteUpdate(empty, key("Backspace", threeRows)).state.page).toEqual({ _tag: "task", taskId: "t1" });

  const root = initialPalette("search");
  expect(paletteUpdate(root, key("Backspace", threeRows))).toEqual({ state: root, intent: { _tag: "Ignored" } });
});

test("the arrows wrap around, and count from the last row shown after the list got shorter", () => {
  const start = initialPalette("search");
  expect(run(start, [key("ArrowUp", threeRows)]).state.selected).toBe(2);
  expect(run(start, [key("ArrowDown", threeRows), key("ArrowDown", threeRows), key("ArrowDown", threeRows)]).state.selected).toBe(
    0,
  );

  // Row 4 was selected, then a filter left three rows: row 2 is the one shown as selected.
  const shrunk = { ...start, selected: 4 };
  expect(paletteUpdate(shrunk, key("ArrowDown", threeRows)).state.selected).toBe(0);
  expect(paletteUpdate(shrunk, key("Enter", threeRows, { meta: true, shift: false })).intent).toEqual({
    _tag: "Run",
    index: 2,
    modifiers: { meta: true, shift: false },
  });
});

test("an armed delete survives the mouse resting on it, and is disarmed by moving away or typing", () => {
  const armed = run({ ...initialPalette("search"), page: { _tag: "task", taskId: "t1" }, selected: 2 }, [
    { _tag: "Armed", rowId: "delete" },
    { _tag: "Hovered", index: 2, rows: 3 },
  ]).state;
  expect(armed.armed).toBe("delete");
  expect(paletteUpdate(armed, key("Enter", threeRows)).intent).toEqual({ _tag: "Run", index: 2, modifiers: plain });

  expect(paletteUpdate(armed, { _tag: "Hovered", index: 1, rows: 3 }).state).toEqual({ ...armed, selected: 1, armed: null });
  expect(paletteUpdate(armed, key("ArrowUp", threeRows)).state.armed).toBe(null);
  expect(paletteUpdate(armed, { _tag: "Typed", query: "d" }).state).toEqual({ ...armed, query: "d", selected: 0, armed: null });
});

test("Tab opens the selected row's choices with a clean field; without choices it still keeps the focus in the palette", () => {
  const rows: ReadonlyArray<PaletteRowLike> = [{}, { more: { _tag: "task", taskId: "t2" } }];
  const before: PaletteState = {
    ...initialPalette("search"),
    query: "inv",
    selected: 1,
    notice: { text: "Added to the backlog: x", bad: false },
  };
  expect(paletteUpdate(before, key("Tab", rows))).toEqual({
    state: { ...initialPalette("search"), page: { _tag: "task", taskId: "t2" } },
    intent: { _tag: "None" },
  });
  expect(paletteUpdate(before, key("Tab", rows, { meta: false, shift: true }))).toEqual({
    state: before,
    intent: { _tag: "None" },
  });
  expect(paletteUpdate({ ...before, selected: 0 }, key("Tab", rows)).intent).toEqual({ _tag: "None" });
});

test("Enter that confirms an input method composition is left to the field", () => {
  const start = initialPalette("search");
  expect(paletteUpdate(start, key("Enter", threeRows, plain, true))).toEqual({ state: start, intent: { _tag: "Ignored" } });
});

test("a refused write names the reason it knows, and says something for one it does not", () => {
  const start = initialPalette("search");
  const notice = (reason: string | undefined) => paletteUpdate(start, { _tag: "Failed", reason }).state.notice;
  expect(notice("TimeOverlap")).toEqual({ text: "This overlaps time already recorded.", bad: true });
  expect(notice("SomethingNew")).toEqual({ text: "That did not work.", bad: true });
  expect(notice(undefined)).toEqual({ text: "That did not work.", bad: true });
});

test("a created task clears the field for the next one and says where it went", () => {
  const typing: PaletteState = { ...initialPalette("create"), query: "Write the report", selected: 1 };
  expect(paletteUpdate(typing, { _tag: "Created", title: "Write the report", planned: true }).state).toEqual({
    ...initialPalette("create"),
    notice: { text: "Planned for today: Write the report", bad: false },
  });
  expect(paletteUpdate(typing, { _tag: "Created", title: "Write the report", planned: false }).state.notice).toEqual({
    text: "Added to the backlog: Write the report",
    bad: false,
  });
});

test("⌘K or Ctrl+K toggles the palette, a bare C opens a new task unless typed into a field, other combinations do nothing", () => {
  const press = (
    key: string,
    mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {},
    typing = false,
  ) => paletteShortcut({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }, () => typing);
  expect([
    press("k", { metaKey: true }),
    press("K", { ctrlKey: true }),
    press("k", { metaKey: true, shiftKey: true }),
    press("k"),
    press("c"),
    press("c", {}, true),
    press("c", { metaKey: true }),
    press("C", { shiftKey: true }),
  ]).toEqual(["toggle", "toggle", null, null, "create", null, null, null]);
});
