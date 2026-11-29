import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/**
 * How tall a gap opens, by what the list shows: its open height takes the
 * space a task needs with the list's spacing below it, its outline the task.
 */
const SIZES = {
  /** A `TaskCard` on a board or a planning day. */
  card: { open: "h-[74px]", outline: "h-[66px] rounded-lg" },
  /** A card in the backlog drawer. */
  chip: { open: "h-[36px]", outline: "h-[32px] rounded-md" },
  /** A row of the backlog list. */
  row: { open: "h-10", outline: "h-10 rounded-sm" },
} as const;

/**
 * The gap a list opens where a dragged task would land, before a task or at
 * the list's end: the tasks below slide down to make room while `animates`
 * (a drag is over the component) and back once the drag leaves; a drop closes
 * it at once, as the task takes its place. An open gap names where it is in
 * `data-drop-gap`: the task it opens before, or "end".
 */
export const DropGap = <M>(
  h: Html.H<M>,
  options: {
    readonly open: boolean;
    readonly animates: boolean;
    readonly size: keyof typeof SIZES;
    /** The id of the task the gap opens before, or "end". */
    readonly at: string;
  },
) => {
  const size = SIZES[options.size];
  return h.div
    .attrs(options.open ? { "aria-hidden": "true", "data-drop-gap": options.at } : { "aria-hidden": "true" })
    .class(
      cn(
        "overflow-hidden",
        options.animates && "motion-safe:transition-[height] motion-safe:duration-200 motion-safe:ease-out",
        options.open ? size.open : "h-0",
      ),
    )
    .children(h.div.class("border border-dashed border-primary/40 bg-primary/5", size.outline));
};
