import type * as Html from "@effect/ui/html/Html";
import { type Card, cardBadge } from "@/lib/cards";
import { formatEstimate, formatMs, formatShortDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Icon } from "../ui/Icon";
import { Timer, Triangle } from "../ui/icons";
import { LabelBadge } from "./LabelBadge";
import { StatusBadge } from "./StatusBadge";

/**
 * A task on a board or a planning day: its status, ticket key and title, then
 * its note ("Booked in Everhour" or "Carried over"), the estimate (what is left of it, or the day's budget), the
 * time tracked on the day, its labels, and when it was created. Returns the
 * card's builder, so the board chains its key, drag and drop, and click.
 */
export const TaskCard = <M>(
  h: Html.H<M>,
  options: {
    readonly card: Card;
    /** The key of the ticket the task mirrors (`ENG-58`), shown before the title. */
    readonly issueKey: string | undefined;
    /** How long "1d" of an estimate is. */
    readonly workdayMinutes: number;
  },
) => {
  const { card, issueKey, workdayMinutes } = options;
  const { task } = card.item;
  const active = card.badge === "in_progress";
  const note = cardBadge(card);
  const hasTime = card.trackedMs >= 1000;
  const hasMeta = card.minutes !== null || task.labels.length > 0 || hasTime || note !== undefined;

  return h.div
    .class(
      "group cursor-pointer rounded-lg border border-border bg-card p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-shadow hover:shadow-[0_2px_8px_rgba(0,0,0,0.08)]",
    )
    .children(
      h.div
        .class("flex items-start gap-2")
        .children(
          StatusBadge(h, card.badge, { className: "mt-0.5" }),
          h.span
            .class("min-w-0 flex-1 text-[13px] font-medium leading-snug text-foreground")
            .children(
              issueKey !== undefined &&
                h.span
                  .class("mr-1.5 whitespace-nowrap font-mono text-[11px] font-normal text-muted-foreground")
                  .children(issueKey),
              task.title,
            ),
        ),
      hasMeta &&
        h.div.class("mt-2 flex items-center gap-2 pl-[22px]").children(
          note !== undefined &&
            h.span
              .class("inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground")
              .children(note),
          card.minutes !== null &&
            h.span
              .class("inline-flex items-center gap-0.5 text-[11px] text-muted-foreground")
              .children(Icon(h, Triangle, "h-3 w-3"), formatEstimate(card.minutes, workdayMinutes)),
          hasTime &&
            h.span
              // Merged with `cn`: amber replaces the muted colour.
              .class(cn("inline-flex items-center gap-0.5 text-[11px] text-muted-foreground", active && "text-amber-500"))
              .children(Icon(h, Timer, cn("h-3 w-3", active && "animate-pulse")), formatMs(card.trackedMs)),
          task.labels.map((label) => LabelBadge(h, label).key(label.id)),
        ),
      h.div
        .class("mt-1.5 pl-[22px] text-[11px] text-muted-foreground/60")
        .children(`Created ${formatShortDate(task.createdAtMs)}`),
    );
};
