import type * as Html from "@effect/ui/html/Html";
import type { IconNode, SVGProps } from "lucide";

/** An icon's shape attributes as strings, without lucide's `key`, which is no SVG attribute. */
const shapeAttrs = (attrs: SVGProps): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(attrs)) {
    if (name !== "key" && value !== undefined) out[name] = String(value);
  }
  return out;
};

const shape = <M>(h: Html.H<M>, tag: string, attrs: SVGProps) => {
  const a = shapeAttrs(attrs);
  switch (tag) {
    case "circle":
      return h.circle.attrs(a);
    case "ellipse":
      return h.ellipse.attrs(a);
    case "line":
      return h.line.attrs(a);
    case "polygon":
      return h.polygon.attrs(a);
    case "polyline":
      return h.polyline.attrs(a);
    case "rect":
      return h.rect.attrs(a);
    default:
      return h.path.attrs(a);
  }
};

/**
 * A lucide icon (from `./icons`), drawn in the text colour, 24 by 24 unless
 * `className` sizes it, as lucide draws it. Decorative: the control
 * it sits in names what it does.
 */
export const Icon = <M>(h: Html.H<M>, node: IconNode, className = "h-4 w-4") =>
  h.svg
    .class(className)
    .attrs({
      width: "24",
      height: "24",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(node.map(([tag, attrs]) => shape(h, tag, attrs)));
