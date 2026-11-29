import type * as Component from "@effect/ui/Component";
import type * as Html from "@effect/ui/html/Html";
import type * as View from "@effect/ui/View";
import type { Menu } from "@effect/ui-kit/Menu";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon";
import { ChevronRight } from "./icons";

/**
 * The parts of a ui-kit `Menu`. A `ContextMenu`'s parts have the same
 * `positioner`, `popup`, `item` and `separator`, so the functions here draw
 * both; `ContextMenu.ts` holds the context menu's own classes.
 */
type MenuParts = Component.Headless.Parts<typeof Menu>;

type MenuLike = Pick<MenuParts, "mounted" | "positioner" | "popup" | "item" | "separator">;

/**
 * The positioner is a popover in the top layer: the browser gives it a
 * border, padding, a background and `overflow: auto`, which the popup draws
 * instead.
 */
const POSITIONER = "m-0 overflow-visible border-0 bg-transparent p-0 outline-none";

const POPUP =
  "z-50 max-h-(--available-height) min-w-[8rem] overflow-y-auto overflow-x-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none";

const ITEM =
  "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

const SUB_TRIGGER =
  "flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-popup-open:bg-accent [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

const SEPARATOR = "-mx-1 my-1 h-px bg-muted";

/** The classes `MenuContent` and `MenuItem` use, per kind of menu. */
export interface MenuClasses {
  readonly popup: string;
  readonly item: string;
  readonly subTrigger: string;
  readonly separator: string;
}

/** A dropdown menu's classes. */
export const DROPDOWN: MenuClasses = { popup: POPUP, item: ITEM, subTrigger: SUB_TRIGGER, separator: SEPARATOR };

/**
 * The open menu: the positioner, and the popup with the items in it.
 * `className` wins over the popup's classes. Nothing while the menu is closed,
 * so a closed menu's items never match a page's text, and submenus mount only
 * when opened.
 */
export const MenuContent = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  menu: MenuLike,
  options: { readonly className?: string; readonly classes?: MenuClasses; readonly children: C },
) =>
  menu.mounted
    ? menu
        .positioner(h.div.class(POSITIONER))
        .children(
          menu.popup(h.div.class(cn((options.classes ?? DROPDOWN).popup, options.className))).children(options.children),
        )
    : null;

/** One item, reported by `Picked` with `value`; add its children. */
export const MenuItem = <M>(
  h: Html.H<M>,
  menu: MenuLike,
  value: string,
  options: { readonly className?: string; readonly classes?: MenuClasses } = {},
) => menu.item({ element: h.div.class(cn((options.classes ?? DROPDOWN).item, options.className)), value });

/**
 * The item of `menu` that opens `submenu` (drawn inside `menu`'s popup with
 * `parentItem: value`), with a chevron after `label`.
 */
export const MenuSubTrigger = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  menu: MenuLike,
  submenu: Pick<MenuParts, "submenuTrigger">,
  value: string,
  options: { readonly classes?: MenuClasses; readonly children: C },
) =>
  menu
    .item({ element: submenu.submenuTrigger(h.div.class((options.classes ?? DROPDOWN).subTrigger)), value })
    .children(options.children, Icon(h, ChevronRight, "ml-auto h-4 w-4"));

export const MenuSeparator = <M>(h: Html.H<M>, menu: MenuLike, classes: MenuClasses = DROPDOWN) =>
  menu.separator(h.div.class(classes.separator));
