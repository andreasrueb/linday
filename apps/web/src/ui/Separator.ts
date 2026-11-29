import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/**
 * A decorative line between sections, hidden from assistive technology.
 */
export const Separator = <M>(
  h: Html.H<M>,
  options: { readonly orientation?: "horizontal" | "vertical"; readonly className?: string } = {},
) => {
  const orientation = options.orientation ?? "horizontal";
  return h.div
    .attrs({ role: "none", "data-orientation": orientation })
    .class(cn("shrink-0 bg-border", orientation === "horizontal" ? "h-[1px] w-full" : "h-full w-[1px]", options.className));
};
