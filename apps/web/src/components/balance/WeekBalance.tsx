import { Link } from "@tanstack/react-router";
import { useBalance } from "@/atoms/balance";
import { useToday } from "@/atoms/today";
import { mondayOf } from "@/integrations/everhour/status";
import { formatBalance } from "@/lib/balance";
import { formatWeekday } from "@/lib/format";
import { formatHours } from "@/lib/schedule";

/**
 * This week's difference beside the balance, above the week's days. Only the
 * days that are over count, so Monday morning does not read a whole week short.
 * Nothing shows while the balance has no start.
 */
export function WeekBalance() {
  const today = useToday();
  const state = useBalance();
  if (state._tag !== "Ready") return null;
  const { balance } = state;
  const monday = mondayOf(today);
  const week = balance.days.filter((day) => day.day >= monday);
  const target = week.reduce((sum, day) => sum + day.targetMinutes, 0);
  const worked = week.reduce((sum, day) => sum + day.workedMinutes, 0);
  return (
    <div className="sticky left-0 flex items-center gap-3 border-b px-4 py-1.5 text-[11.5px] text-muted-foreground">
      {week.length === 0 ? (
        <span>This week starts today</span>
      ) : (
        <span className="tabular-nums">
          This week <b className="font-semibold text-foreground">{formatBalance(worked - target)}</b> so far ·{" "}
          {formatHours(worked)} of {formatHours(target)}, {formatWeekday(week[0]!.day)}
          {week.length > 1 && ` to ${formatWeekday(week.at(-1)!.day)}`}
        </span>
      )}
      <Link to="/cycles" className="ml-auto tabular-nums hover:text-foreground">
        Balance <b className="font-semibold text-foreground">{formatBalance(balance.minutes)}</b>
      </Link>
    </div>
  );
}
