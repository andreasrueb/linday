import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

const BASE =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

const COMPACT =
  "h-7 rounded-md border bg-background px-2 text-[12px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** A small field's classes, for a row of them in a card's form; `className` wins over them. */
export const compactFieldClass = (className?: string): string => cn(COMPACT, className);

/** A text field's classes; `className` wins over them. */
const inputClass = (className?: string): string => cn(BASE, className);

/**
 * A text field. Its value lives in the Model:
 * chain `.value(model.x)` and an `input` handler.
 */
export const Input = <M>(h: Html.H<M>, options: { readonly className?: string } = {}) =>
  h.input.class(inputClass(options.className));
