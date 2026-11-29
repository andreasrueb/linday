import type { Label } from "@linday/shared";
import * as Schema from "effect/Schema";
import type { TaskSummary } from "@/data/Reads";
import { matches } from "@/lib/palette";

/*
 * What the backlog shows for a search text, filters and a sort: which tasks,
 * in what order, in which label groups, and where a dragged task lands. Pure,
 * so it is tested without the list or the drawer.
 */

export const BACKLOG_SORTS = ["manual", "newest", "oldest", "estimate"] as const;
export type BacklogSort = (typeof BACKLOG_SORTS)[number];

/** Sizes of an estimate: none, up to 1h, up to 4h, more. */
export const ESTIMATE_BUCKETS = ["none", "short", "medium", "long"] as const;
export type EstimateBucket = (typeof ESTIMATE_BUCKETS)[number];

/** Whether a task mirrors a Linear issue or is the user's own. */
export const BACKLOG_SOURCES = ["linear", "own"] as const;
export type BacklogSource = (typeof BACKLOG_SOURCES)[number];

/** Stands for "no label" among the label ids of a filter, and for that group in the list. */
export const NO_LABEL = "__no_label__";

/**
 * How the backlog is sorted, grouped and filtered: the root keeps it in its
 * Model while the app runs, and the list and the drawer show it alike.
 */
export const BacklogView = Schema.Struct({
  sort: Schema.Literals(BACKLOG_SORTS),
  /** Whether the list shows the tasks in label groups. The drawer is always flat. */
  grouped: Schema.Boolean,
  /** Label ids, or `NO_LABEL`. A task passes with any of them; none selected means all. */
  labels: Schema.Array(Schema.String),
  estimates: Schema.Array(Schema.Literals(ESTIMATE_BUCKETS)),
  sources: Schema.Array(Schema.Literals(BACKLOG_SOURCES)),
});
export type BacklogView = typeof BacklogView.Type;

export const DEFAULT_VIEW: BacklogView = { sort: "manual", grouped: true, labels: [], estimates: [], sources: [] };

const estimateBucket = (minutes: number | null): EstimateBucket =>
  minutes === null ? "none" : minutes <= 60 ? "short" : minutes <= 240 ? "medium" : "long";

/** How many kinds of filter (label, estimate, source) hide tasks. */
export const filterCount = (view: BacklogView): number =>
  [view.labels, view.estimates, view.sources].filter((selected) => selected.length > 0).length;

export const withoutFilters = (view: BacklogView): BacklogView => ({ ...view, labels: [], estimates: [], sources: [] });

const byPosition = (a: TaskSummary, b: TaskSummary) => a.position - b.position || a.id.localeCompare(b.id);

const ORDER: Record<BacklogSort, (a: TaskSummary, b: TaskSummary) => number> = {
  manual: byPosition,
  newest: (a, b) => b.createdAtMs - a.createdAtMs || byPosition(a, b),
  oldest: (a, b) => a.createdAtMs - b.createdAtMs || byPosition(a, b),
  // The smallest first; a task without an estimate has no size and comes last.
  estimate: (a, b) =>
    (a.estimateMinutes ?? Number.POSITIVE_INFINITY) - (b.estimateMinutes ?? Number.POSITIVE_INFINITY) ||
    byPosition(a, b),
};

/**
 * The tasks of `tasks` the view shows, in its order: those matching every word
 * of `query` in their title, Linear key or a label name, and every kind of
 * filter that has something selected.
 */
export const visibleTasks = (
  tasks: ReadonlyArray<TaskSummary>,
  keys: ReadonlyMap<string, string>,
  view: BacklogView,
  query: string,
): ReadonlyArray<TaskSummary> =>
  tasks
    .filter((task) => {
      const key = keys.get(task.id);
      if (view.labels.length > 0) {
        const labelled = task.labels.some((label) => view.labels.includes(label.id));
        if (!(task.labels.length === 0 ? view.labels.includes(NO_LABEL) : labelled)) return false;
      }
      if (view.estimates.length > 0 && !view.estimates.includes(estimateBucket(task.estimateMinutes))) return false;
      if (view.sources.length > 0 && !view.sources.includes(key === undefined ? "own" : "linear")) return false;
      return matches([key ?? "", task.title, ...task.labels.map((label) => label.name)].join(" "), query);
    })
    .sort(ORDER[view.sort]);

export interface LabelGroup {
  /** The label's id, or `NO_LABEL`. */
  readonly id: string;
  readonly label: Label | null;
  readonly tasks: ReadonlyArray<TaskSummary>;
}

/**
 * `tasks` in groups by their first label, keeping their order: the tasks
 * without a label first, then the labels by name. `keepNoLabel` shows the
 * "no label" group even when empty, as a place to drop a task.
 */
export const groupByLabel = (tasks: ReadonlyArray<TaskSummary>, keepNoLabel: boolean): ReadonlyArray<LabelGroup> => {
  const unlabelled: TaskSummary[] = [];
  const byLabel = new Map<string, { readonly label: Label; readonly tasks: TaskSummary[] }>();
  for (const task of tasks) {
    const first = task.labels[0];
    if (first === undefined) unlabelled.push(task);
    else if (byLabel.has(first.id)) byLabel.get(first.id)!.tasks.push(task);
    else byLabel.set(first.id, { label: first, tasks: [task] });
  }
  const groups: LabelGroup[] = [...byLabel.values()]
    .sort((a, b) => a.label.name.localeCompare(b.label.name))
    .map(({ label, tasks: labelled }) => ({ id: label.id, label, tasks: labelled }));
  return keepNoLabel || unlabelled.length > 0 ? [{ id: NO_LABEL, label: null, tasks: unlabelled }, ...groups] : groups;
};

export interface LabelChoices {
  readonly labels: ReadonlyArray<Label>;
  /** Whether "no label" is offered. */
  readonly noLabel: boolean;
}

/**
 * The labels the filter offers: those on a backlog task, by name. A selected
 * one stays offered after its last task left the backlog, so it can be turned
 * off again.
 */
export const labelChoices = (
  tasks: ReadonlyArray<TaskSummary>,
  labels: ReadonlyArray<Label>,
  selected: ReadonlyArray<string>,
): LabelChoices => {
  const used = new Set(tasks.flatMap((task) => task.labels.map((label) => label.id)));
  return {
    labels: labels
      .filter((label) => used.has(label.id) || selected.includes(label.id))
      .sort((a, b) => a.name.localeCompare(b.name)),
    noLabel: selected.includes(NO_LABEL) || tasks.some((task) => task.labels.length === 0),
  };
};

/** Where a drop in a list landed: on a task (above or below its middle), or below the last one (`null`). */
export type DropPoint = { readonly taskId: string; readonly lowerHalf: boolean } | null;

/**
 * The task a task dropped at `point` in the list `ids` (as shown) goes after:
 * the one above the drop point, or null at the top. `ids` may still hold the
 * dragged task.
 */
export const dropAfter = (ids: ReadonlyArray<string>, taskId: string, point: DropPoint): string | null => {
  const others = ids.filter((id) => id !== taskId);
  const index = point === null ? others.length : others.indexOf(point.taskId) + (point.lowerHalf ? 1 : 0);
  return index > 0 ? (others[index - 1] ?? null) : null;
};

/** Creating a task from the search: idle, or running, when a second Create would make a second task. */
export const SearchCreate = Schema.Union([Schema.TaggedStruct("Idle", {}), Schema.TaggedStruct("Creating", {})]);
export type SearchCreate = typeof SearchCreate.Type;
export const IDLE_SEARCH_CREATE: SearchCreate = { _tag: "Idle" };
