import type * as Html from "effect/ui/html/Html";
import type * as View from "effect/ui/View";
import type { AlertDialogParts } from "effect/ui/kit/AlertDialog";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon";
import { X } from "./icons";

/**
 * The parts of a ui-kit `Dialog` or `AlertDialog` (the same parts): the
 * consumer calls `Dialog(h, { props: { open }, onEmit, view: (dialog) => ... })`
 * and draws the popup with `DialogContent(h, dialog, { ... })`.
 */
type DialogParts = AlertDialogParts;

/**
 * The kit's `<dialog>` portal has no box of its own (0 by 0 at the window's
 * corner), so Playwright takes the dialog role it carries as hidden while it
 * is open, and a spec's `expect(dialog).toBeHidden()` passes at once. Sized to
 * the window it is visible until the kit removes it. It holds only fixed
 * layers, so their places do not change.
 */
export const PORTAL = "h-full! w-full!";

const OVERLAY = "fixed inset-0 z-50 bg-black/80 [-webkit-app-region:no-drag]";
const VIEWPORT = "fixed inset-0 z-50 grid place-items-center p-4 [-webkit-app-region:no-drag]";
const POPUP = "relative grid w-full max-w-lg gap-4 border bg-background p-6 shadow-lg sm:rounded-lg [-webkit-app-region:no-drag]";
const CLOSE =
  "absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none";

/**
 * The open dialog: a dark
 * overlay, the popup centred, and a close button (named "Close") in its
 * corner unless `close: false`. `className` wins over the popup's classes.
 * Nothing while the dialog is closed.
 */
export const DialogContent = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  dialog: DialogParts,
  options: { readonly className?: string; readonly close?: boolean; readonly children: C },
) =>
  dialog
    .portal(h.div.class(PORTAL))
    ?.children(
      dialog.backdrop(h.div.class(OVERLAY)),
      dialog
        .viewport(h.div.class(VIEWPORT))
        .children(
          dialog
            .popup(h.div.class(cn(POPUP, options.className)))
            .children(
              options.children,
              options.close !== false &&
                dialog
                  .close(h.button.attr("type", "button").class(CLOSE))
                  .children(Icon(h, X, "h-4 w-4"), h.span.class("sr-only").children("Close")),
            ),
        ),
    );

/** The dialog's title, which names it (`role="dialog"` with this name). */
export const DialogTitle = <M>(h: Html.H<M>, dialog: DialogParts, className?: string) =>
  dialog.title(h.h2.class(cn("text-lg font-semibold leading-none tracking-tight", className)));
