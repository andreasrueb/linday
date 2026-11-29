import type * as Html from "@effect/ui/html/Html";
import type { Label } from "@linday/shared";

/** A label's coloured dot and name; `compact` shows the dot only, named in its tooltip. */
export const LabelBadge = <M>(h: Html.H<M>, label: Label, options: { readonly compact?: boolean } = {}) =>
  options.compact === true
    ? h.span
        .attr("title", label.name)
        .class("inline-block h-2.5 w-2.5 shrink-0 rounded-full")
        .style({ backgroundColor: label.color })
    : h.span
        .class("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none")
        .style({ backgroundColor: `${label.color}18`, color: label.color })
        .children(
          h.span.class("inline-block h-1.5 w-1.5 shrink-0 rounded-full").style({ backgroundColor: label.color }),
          label.name,
        );
