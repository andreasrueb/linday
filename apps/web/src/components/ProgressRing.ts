import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/**
 * A ring filled to `value` percent: green when complete, the primary colour
 * for today, grey otherwise. Decorative: the numbers beside it say the same.
 */
export const ProgressRing = <M>(
  h: Html.H<M>,
  options: {
    readonly value: number;
    readonly size?: number;
    readonly strokeWidth?: number;
    readonly variant?: "current" | "complete" | "default";
  },
) => {
  const size = options.size ?? 20;
  const strokeWidth = options.strokeWidth ?? 2.5;
  const variant = options.variant ?? "default";
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(options.value, 100) / 100) * circumference;
  const centre = String(size / 2);
  return h.svg
    .class("shrink-0")
    .attrs({ width: String(size), height: String(size), viewBox: `0 0 ${size} ${size}` })
    .children(
      h.circle
        .class("text-border")
        .attrs({
          cx: centre,
          cy: centre,
          r: String(radius),
          fill: "none",
          stroke: "currentColor",
          "stroke-width": String(strokeWidth),
        }),
      options.value > 0 &&
        h.circle
          .class(
            cn(
              variant === "complete" && "text-green-500",
              variant === "current" && "text-primary",
              variant === "default" && "text-muted-foreground/60",
            ),
          )
          .attrs({
            cx: centre,
            cy: centre,
            r: String(radius),
            fill: "none",
            stroke: "currentColor",
            "stroke-width": String(strokeWidth),
            "stroke-linecap": "round",
            "stroke-dasharray": String(circumference),
            "stroke-dashoffset": String(offset),
            transform: `rotate(-90 ${centre} ${centre})`,
          }),
    );
};
