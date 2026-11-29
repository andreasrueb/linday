import * as Mount from "@effect/ui/Mount";
import * as HtmlSubscription from "@effect/ui/html/HtmlSubscription";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

/**
 * Marks the element as a modal while it is shown (`HtmlSubscription.holdModal`):
 * document listeners then report `modal`, so a page's `shortcuts` (rows
 * without `whileModal`) and the palette's C stay quiet behind it. For what
 * the browser does not open as a modal: a popover (`PopoverContent`) or a
 * question drawn on the page. The kit's dialogs and menus hold it themselves.
 */
export const HoldModal = Mount.makeStream("HoldModal", {}, (node: Element) =>
  Stream.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => HtmlSubscription.holdModal(node)),
      (release) => Effect.sync(release),
    ).pipe(Effect.as(Stream.never)),
  ),
);
