import type * as Component from "@effect/ui/Component";
import type * as Html from "@effect/ui/html/Html";
import type * as View from "@effect/ui/View";
import type { Popover } from "@effect/ui-kit/Popover";
import { cn } from "@/lib/utils";
import { HoldModal } from "./holdModal";

type PopoverParts = Component.Headless.Parts<typeof Popover>;

const POPUP = "z-50 w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none";

/**
 * The open popover, with the children in its popup.
 * Placement (`side`, `align`, `sideOffset`) are the Popover's props;
 * `className` wins over the popup's classes. Nothing while it is closed.
 * While open the page's shortcuts are off (`HoldModal`), as behind a menu.
 */
export const PopoverContent = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  popover: PopoverParts,
  options: { readonly className?: string; readonly children: C },
) =>
  popover
    .portal(h.dialog)
    ?.children(
      popover
        .positioner(h.div)
        .children(
          popover
            .popup(h.div.class(cn(POPUP, options.className)))
            // The kit's parts have mounts of their own; an element takes one.
            .children(h.div.class("contents").onMount(HoldModal()).children(options.children)),
        ),
    );
