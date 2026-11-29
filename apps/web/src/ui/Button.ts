import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/** A button's looks. */
export type ButtonVariant = "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
export type ButtonSize = "default" | "sm" | "lg" | "icon";

export interface ButtonOptions {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  /** Classes that win over the variant's and size's. */
  readonly className?: string | undefined;
}

const BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

const VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-primary text-primary-foreground hover:bg-primary/90",
  destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
  outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  ghost: "hover:bg-accent hover:text-accent-foreground",
  link: "text-primary underline-offset-4 hover:underline",
};

const SIZES: Record<ButtonSize, string> = {
  default: "h-10 px-4 py-2",
  sm: "h-9 rounded-md px-3",
  lg: "h-11 rounded-md px-8",
  icon: "h-10 w-10",
};

/**
 * A button's classes, for any element that looks like one (a link styled as a
 * button). Conflicting classes in `className` replace the variant's, through
 * `tailwind-merge`.
 */
export const buttonClass = (options: ButtonOptions = {}): string =>
  cn(BASE, VARIANTS[options.variant ?? "default"], SIZES[options.size ?? "default"], options.className);

/** A `<button type="button">` with a button's looks; chain `.on`, `.disabled` and children. */
export const Button = <M>(h: Html.H<M>, options: ButtonOptions = {}) =>
  h.button.attr("type", "button").class(buttonClass(options));
