import * as Mount from "@effect/ui/Mount";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

/**
 * Reports the element's width in whole pixels, at once and whenever it
 * changes. Charts draw in pixels so their text keeps its size, and draw
 * nothing until the first width arrives.
 */
export const TrackWidth = Mount.makeStream("TrackWidth", {}, (node: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        // Called once at once with the element's size, then on every change.
        const observer = new ResizeObserver((entries) => {
          const width = entries.at(-1)?.contentRect.width;
          if (width !== undefined) Queue.offerUnsafe(queue, Math.floor(width));
        });
        observer.observe(node);
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  ).pipe(Stream.changes),
);
