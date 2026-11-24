import { type ReactNode, useEffect, useRef } from "react";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Search, SlidersHorizontal, X } from "lucide-react";
import type { Label } from "@linday/shared";
import { useBacklog } from "@/atoms/backlog";
import { createTaskFn, labelsAtom } from "@/atoms/data";
import { backlogSearchAtom, backlogViewAtom } from "@/atoms/ui";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  BACKLOG_SORTS,
  BACKLOG_SOURCES,
  type BacklogSort,
  type BacklogSource,
  ESTIMATE_BUCKETS,
  type EstimateBucket,
  filterCount,
  labelChoices,
  NO_LABEL,
  toggled,
  withoutFilters,
} from "@/lib/backlogView";
import { isEditable } from "@/lib/dom";
import { cn } from "@/lib/utils";

const SORT_NAMES: Record<BacklogSort, string> = {
  manual: "Manual",
  newest: "Newest",
  oldest: "Oldest",
  estimate: "Estimate",
};
const ESTIMATE_NAMES: Record<EstimateBucket, string> = {
  none: "None",
  short: "Up to 1h",
  medium: "1h to 4h",
  long: "Over 4h",
};
const SOURCE_NAMES: Record<BacklogSource, string> = { linear: "Linear", own: "Own" };
const NO_LABELS: ReadonlyArray<Label> = [];

interface BacklogFilterBarProps {
  /** Text beside the icon of the view button, where there is room for it. */
  viewLabel?: string;
  /** Offer grouping by label: the list groups, the drawer never does. */
  grouping?: boolean;
  /** Show how much of the backlog is left ("3 of 6") in the field, where no count stands beside it. */
  count?: boolean;
  placeholder?: string;
  /** Where the view options open. Beside the drawer they open to the left, so its tasks stay in sight. */
  side?: "bottom" | "left";
  className?: string;
}

/**
 * The search field of the backlog and the one button holding its sort,
 * grouping and filters. The list and the drawer show the same view, so both
 * mount this bar; "/" focuses the search.
 */
export function BacklogFilterBar({
  viewLabel,
  grouping = false,
  count = false,
  placeholder = "Search",
  side = "bottom",
  className,
}: BacklogFilterBarProps) {
  const { all, visible, keys } = useBacklog();
  const [view, setView] = useAtom(backlogViewAtom);
  const [query, setQuery] = useAtom(backlogSearchAtom);
  const labels = AsyncResult.getOrElse(useAtomValue(labelsAtom), () => NO_LABELS);
  const input = useRef<HTMLInputElement>(null);

  const choices = labelChoices(all, labels, view.labels);
  const filters = filterCount(view);
  const changed = filters > 0 || view.sort !== "manual";
  const hasSources = keys.size > 0 || view.sources.length > 0;
  const narrowedTo = count && visible.length !== all.length;

  // A search is for the moment: the next time the backlog opens it shows everything the filters allow.
  useEffect(() => () => setQuery(""), [setQuery]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // No check of the shift key: on many keyboards "/" is typed with it.
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditable(event.target) || document.querySelector('[role="dialog"], [role="menu"]') !== null) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Popover>
      {/* The options hang on the whole bar, not the button: left of the drawer, or under the list's toolbar. */}
      <PopoverAnchor asChild>
        <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
          <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border bg-background px-2 text-muted-foreground focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
            <Search className="size-3.5 shrink-0" />
            <input
              ref={input}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                if (query === "") input.current?.blur();
                else setQuery("");
              }}
              aria-label="Search backlog"
              placeholder={narrowedTo ? "Search" : placeholder}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            {narrowedTo && (
              <span className="shrink-0 text-[11px] tabular-nums">
                {visible.length} of {all.length}
              </span>
            )}
            {query === "" && !narrowedTo && (
              <kbd className="inline-grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded border bg-muted px-1 font-sans text-[11px]">
                /
              </kbd>
            )}
            {query !== "" && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="shrink-0 rounded p-0.5 hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </label>

          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="View options"
              title="Sort and filter"
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
                changed
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="size-3.5" />
              {viewLabel}
              {filters > 0 && <span className="tabular-nums">{filters}</span>}
            </button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        side={side}
        align={side === "left" ? "start" : "end"}
        sideOffset={side === "left" ? 12 : 4}
        className="w-72 p-0 text-[12px]"
      >
        <div className="space-y-3 p-3">
          <Section title="Sort">
            {BACKLOG_SORTS.map((sort) => (
              <Chip key={sort} on={view.sort === sort} onClick={() => setView((v) => ({ ...v, sort }))}>
                {SORT_NAMES[sort]}
              </Chip>
            ))}
            {view.sort !== "manual" && (
              <p className="w-full pt-0.5 text-[11px] text-muted-foreground">Dragging reorders in manual order only.</p>
            )}
          </Section>
          {grouping && (
            <Section title="Group">
              <Chip on={view.grouped} onClick={() => setView((v) => ({ ...v, grouped: true }))}>
                By label
              </Chip>
              <Chip on={!view.grouped} onClick={() => setView((v) => ({ ...v, grouped: false }))}>
                None
              </Chip>
            </Section>
          )}
        </div>
        <div className="space-y-3 border-t p-3">
          {choices.labels.length > 0 && (
            <Section title="Label">
              {choices.labels.map((label) => (
                <Chip
                  key={label.id}
                  on={view.labels.includes(label.id)}
                  onClick={() => setView((v) => ({ ...v, labels: toggled(v.labels, label.id) }))}
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: label.color }} />
                  <span className="max-w-32 truncate">{label.name}</span>
                </Chip>
              ))}
              {choices.noLabel && (
                <Chip
                  on={view.labels.includes(NO_LABEL)}
                  onClick={() => setView((v) => ({ ...v, labels: toggled(v.labels, NO_LABEL) }))}
                >
                  No label
                </Chip>
              )}
            </Section>
          )}
          <Section title="Estimate">
            {ESTIMATE_BUCKETS.map((bucket) => (
              <Chip
                key={bucket}
                on={view.estimates.includes(bucket)}
                onClick={() => setView((v) => ({ ...v, estimates: toggled(v.estimates, bucket) }))}
              >
                {ESTIMATE_NAMES[bucket]}
              </Chip>
            ))}
          </Section>
          {hasSources && (
            <Section title="Source">
              {BACKLOG_SOURCES.map((source) => (
                <Chip
                  key={source}
                  on={view.sources.includes(source)}
                  onClick={() => setView((v) => ({ ...v, sources: toggled(v.sources, source) }))}
                >
                  {SOURCE_NAMES[source]}
                </Chip>
              ))}
            </Section>
          )}
        </div>
        {filters > 0 && (
          <div className="flex items-center justify-between border-t px-3 py-2 text-[11px] text-muted-foreground">
            <span className="tabular-nums">
              {visible.length} of {all.length} shown
            </span>
            <button
              type="button"
              onClick={() => setView(withoutFilters)}
              className="rounded px-1 py-0.5 font-medium text-foreground hover:bg-accent"
            >
              Clear filters
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">{title}</div>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md border px-2",
        on ? "border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** The backlog's size, or how much of it the search and filters leave, e.g. "6 of 17". */
export function BacklogCount({ className }: { className?: string }) {
  const { all, visible } = useBacklog();
  return (
    <span className={cn("text-[11px] tabular-nums text-muted-foreground", className)}>
      {visible.length === all.length ? all.length : `${visible.length} of ${all.length}`}
    </span>
  );
}

/** Shown in place of the tasks when the search and filters leave none: the ways out. */
export function BacklogNoMatch({ className }: { className?: string }) {
  const { view, query } = useBacklog();
  const setView = useAtomSet(backlogViewAtom);
  const setQuery = useAtomSet(backlogSearchAtom);
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const title = query.trim();
  const filtered = filterCount(view) > 0;
  const action = "rounded-md border bg-background px-2 py-1 font-medium text-foreground hover:bg-accent";

  return (
    <div className={cn("flex flex-col items-center gap-2 px-2 text-center text-[12px] text-muted-foreground", className)}>
      <p>No task matches.</p>
      {/* A new task has no label or estimate, so under a filter it would not show. */}
      {title !== "" && !filtered && (
        <button
          type="button"
          onClick={() => {
            // A refused title (too long) stays in the field to be changed.
            void createTask({ title }).then(
              () => setQuery(""),
              () => undefined,
            );
          }}
          className={cn(action, "max-w-full truncate")}
        >
          Create &ldquo;{title}&rdquo;
        </button>
      )}
      {filtered && (
        <button
          type="button"
          onClick={() => {
            setView(withoutFilters);
            setQuery("");
          }}
          className={action}
        >
          Clear {title === "" ? "filters" : "search and filters"}
        </button>
      )}
    </div>
  );
}
