import type * as Html from "@effect/ui/html/Html";
import type { BadgeStatus } from "@/lib/badge";
import { cn } from "@/lib/utils";

const LABELS: Record<BadgeStatus, string> = {
  backlog: "backlog",
  todo: "todo",
  paused: "paused",
  in_progress: "in progress",
  done: "done",
};

const AMBER = "#F59E0B";
const GREY = "#9CA3AF";

/** The icon's shapes, drawn in a 14 by 14 box. */
const shapes = <M>(h: Html.H<M>, status: BadgeStatus) => {
  const ring = (stroke: string) =>
    h.circle.attrs({ cx: "7", cy: "7", r: "5.5", stroke, "stroke-width": "1.5" });
  switch (status) {
    case "backlog":
      return [ring(GREY).attr("stroke-dasharray", "3 2")];
    case "todo":
      return [ring(GREY)];
    case "paused":
      return [
        ring(AMBER),
        h.path.attrs({ d: "M5.6 5v4M8.4 5v4", stroke: AMBER, "stroke-width": "1.5", "stroke-linecap": "round" }),
      ];
    case "in_progress":
      return [ring(AMBER), h.path.attrs({ d: "M7 1.5A5.5 5.5 0 0 0 7 12.5", fill: AMBER })];
    case "done":
      return [
        h.circle.attrs({ cx: "7", cy: "7", r: "6.25", fill: "#5EAD56" }),
        h.path.attrs({
          d: "M4.5 7.2L6.2 8.9L9.5 5.5",
          stroke: "white",
          "stroke-width": "1.5",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      ];
  }
};

/**
 * Linear-style status icon: dashed ring for the backlog, ring for todo, amber
 * ring with bars when paused, half filled when in progress, green check when
 * done. Named by its status unless `decorative`, beside text that already says
 * it.
 */
export const StatusBadge = <M>(
  h: Html.H<M>,
  status: BadgeStatus,
  options: { readonly className?: string; readonly size?: number; readonly decorative?: boolean } = {},
) => {
  const size = String(options.size ?? 14);
  return h.span
    .class(cn("inline-flex shrink-0 items-center justify-center", options.className))
    .attrs(options.decorative === true ? { "aria-hidden": "true" } : { "aria-label": LABELS[status] })
    .children(
      h.svg
        .attrs({ width: size, height: size, viewBox: "0 0 14 14", fill: "none", xmlns: "http://www.w3.org/2000/svg" })
        .children(shapes(h, status)),
    );
};
