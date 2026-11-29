import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/**
 * A line of text centred where a view's content goes: while it loads, when
 * there is nothing to show, or (`error`) when it could not be loaded.
 * `className` wins over the size and text classes.
 */
export const Placeholder = <M>(
  h: Html.H<M>,
  text: string,
  options: { readonly error?: boolean; readonly className?: string } = {},
) =>
  h.div
    .class(
      cn(
        "flex h-full items-center justify-center text-[13px]",
        options.error === true ? "text-destructive" : "text-muted-foreground",
        options.className,
      ),
    )
    .children(text);
