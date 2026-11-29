import { DROPDOWN, type MenuClasses } from "./Menu";

/**
 * The context menu's classes, for `MenuContent`,
 * `MenuItem`, `MenuSubTrigger` and `MenuSeparator` over a ui-kit
 * `ContextMenu`'s parts: `MenuItem(h, contextMenu, "delete", { classes: CONTEXT })`.
 * Submenus are ui-kit `Menu`s with `parentItem`, drawn inside the popup.
 */
export const CONTEXT: MenuClasses = {
  // The same popup as a dropdown's.
  popup: DROPDOWN.popup,
  item: "relative flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
  subTrigger:
    "flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground",
  separator: "-mx-1 my-1 h-px bg-border",
};
