import type * as Html from "@effect/ui/html/Html";

/** A key to press, such as "C" or "⌘K", drawn as a small keycap. */
export const Kbd = <M>(h: Html.H<M>, key: string) =>
  h.kbd
    .class(
      "inline-grid h-[18px] min-w-[18px] place-items-center rounded border bg-muted px-1 font-sans text-[11px] text-muted-foreground",
    )
    .children(key);
