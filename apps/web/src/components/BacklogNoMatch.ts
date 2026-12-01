import type * as Html from "@effect/ui/html/Html";
import { type BacklogView, filterCount } from "@/lib/backlogView";
import { cn } from "@/lib/utils";

const ACTION = "rounded-md border bg-background px-2 py-1 font-medium text-foreground hover:bg-accent";

/**
 * What the backlog list and the drawer show when the search and filters hide
 * every task: under a search alone, "Create" for the typed title (unless
 * `onCreate` is `null`: no task is created here while Linear is connected);
 * under a filter, "Clear" (a new task has no label or estimate, so it would
 * not show).
 */
export const BacklogNoMatch = <M>(
  h: Html.H<M>,
  options: {
    readonly query: string;
    readonly view: BacklogView;
    readonly onCreate: ((title: string) => M) | null;
    /** A task from the search is being created: Create waits for it. */
    readonly creating: boolean;
    readonly onClearFilters: M;
    readonly className: string;
  },
) => {
  const title = options.query.trim();
  const filtered = filterCount(options.view) > 0;
  return h.div
    .class(
      cn("flex flex-col items-center gap-2 px-2 text-center text-[12px] text-muted-foreground", options.className),
    )
    .children(
      h.p("No task matches."),
      title !== "" &&
        !filtered &&
        options.onCreate !== null &&
        h.button
          .attr("type", "button")
          .class(cn(ACTION, "max-w-full truncate"))
          .disabled(options.creating)
          .on("click", options.onCreate(title))
          .children(`Create “${title}”`),
      filtered &&
        h.button
          .attr("type", "button")
          .class(ACTION)
          .on("click", options.onClearFilters)
          .children(`Clear ${title === "" ? "filters" : "search and filters"}`),
    );
};
