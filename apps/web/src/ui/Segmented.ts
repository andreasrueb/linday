import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/**
 * A row of choices of which one is on: a group named `label` of buttons, the
 * chosen one pressed. A click sends `onChange` of its value.
 */
export const Segmented = <M, T extends string>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly value: T;
    readonly options: ReadonlyArray<readonly [T, string]>;
    readonly onChange: (value: T) => M;
  },
) =>
  h.div
    .attrs({ role: "group", "aria-label": options.label })
    .class("inline-flex gap-0.5 rounded-md bg-muted p-0.5")
    .children(
      options.options.map(([option, text]) =>
        h.button
          .key(option)
          .attrs({ type: "button", "aria-pressed": options.value === option ? "true" : "false" })
          .class(
            cn(
              "rounded px-2 py-0.5 text-[11px]",
              options.value === option
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            ),
          )
          .on("click", options.onChange(option))
          .children(text),
      ),
    );
