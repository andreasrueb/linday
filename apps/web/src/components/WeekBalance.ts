import type * as Html from "@effect/ui/html/Html";
import { mondayOf } from "@/integrations/everhour/status";
import { type Balance, formatBalance } from "@/lib/balance";
import { formatWeekday } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { AppRoute } from "../app/routes";

/**
 * This week's difference beside the balance, above the week's days. Only the
 * days that are over count, so Monday morning does not read a whole week
 * short. Nothing shows while the balance has no start (`null`).
 */
export const WeekBalance = <M>(h: Html.H<M>, balance: Balance | null, today: string) => {
  if (balance === null) return null;
  const monday = mondayOf(today);
  const week = balance.days.filter((day) => day.day >= monday);
  const target = week.reduce((sum, day) => sum + day.targetMinutes, 0);
  const worked = week.reduce((sum, day) => sum + day.workedMinutes, 0);
  const first = week[0];
  const last = week.at(-1);
  return h.div.class("sticky left-0 flex items-center gap-3 border-b px-4 py-1.5 text-[11.5px] text-muted-foreground").children(
    first === undefined || last === undefined
      ? h.span("This week starts today")
      : h.span
          .class("tabular-nums")
          .children(
            "This week ",
            h.b.class("font-semibold text-foreground").children(formatBalance(worked - target)),
            ` so far · ${formatHours(worked)} of ${formatHours(target)}, ${formatWeekday(first.day)}`,
            week.length > 1 && ` to ${formatWeekday(last.day)}`,
          ),
    h.a
      .attr("href", AppRoute.print(AppRoute.Review()))
      .class("ml-auto tabular-nums hover:text-foreground")
      .children("Balance ", h.b.class("font-semibold text-foreground").children(formatBalance(balance.minutes))),
  );
};
