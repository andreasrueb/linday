import { Fragment, useState } from "react";
import type { BalanceCorrection, BalanceDay } from "@linday/shared";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type Balance, balanceBefore, formatBalance, type Grouping, type Period, periodsOf } from "@/lib/balance";
import { formatDate, formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";

const CELL = "px-2 py-1.5 text-right tabular-nums";

/** A small bar from a middle line: right for over, left for short. */
function Bar({ minutes, max }: { minutes: number; max: number }) {
  const share = max === 0 ? 0 : Math.min(1, Math.abs(minutes) / max) * 50;
  return (
    <span aria-hidden className="relative inline-block h-2 w-12 align-middle before:absolute before:inset-y-[-1px] before:left-1/2 before:w-px before:bg-border">
      <i
        className={cn("absolute top-px h-1.5 rounded-sm", minutes >= 0 ? "left-1/2 bg-over" : "right-1/2 bg-short")}
        style={{ width: `${share}%` }}
      />
    </span>
  );
}

function CorrectionRow({ correction, balanceAfter }: { correction: BalanceCorrection; balanceAfter: number }) {
  return (
    <tr className="bg-primary/[0.04] text-[11.5px]">
      <td className="px-2 py-1.5 pl-7 text-left">
        {formatDate(correction.day)} · Correction: {correction.note}
      </td>
      <td colSpan={3} />
      <td className={CELL}>{formatBalance(correction.minutes)}</td>
      <td className={CELL}>{formatBalance(balanceAfter)}</td>
    </tr>
  );
}

function DayRow({ day, today, flagged }: { day: BalanceDay; today: string; flagged: boolean }) {
  return (
    <tr className={cn("text-[11px]", flagged ? "bg-short/[0.07]" : "bg-muted/40")}>
      <td className="px-2 py-1 pl-7 text-left">
        {formatDay(day.day, today)}
        {flagged && (
          <span className="ml-1.5 rounded-full border border-short/30 px-1.5 text-[10px] text-short">no time</span>
        )}
      </td>
      <td className={cn(CELL, "py-1")}>{formatHours(day.targetMinutes)}</td>
      <td className={cn(CELL, "py-1")}>
        {day.offMinutes > 0 ? (
          <span className="inline-flex items-center gap-1">
            <i aria-hidden className="time-off-hatch inline-block h-2 w-2.5 rounded-[2px] border" />
            {formatHours(day.offMinutes)}
          </span>
        ) : (
          <span className="text-muted-foreground">0h</span>
        )}
      </td>
      <td className={cn(CELL, "py-1")}>{formatHours(day.workedMinutes)}</td>
      <td className={cn(CELL, "py-1")}>{formatBalance(day.workedMinutes - day.targetMinutes)}</td>
      <td className={cn(CELL, "py-1 text-muted-foreground")}>{formatBalance(day.balanceMinutes)}</td>
    </tr>
  );
}

/**
 * The counted days as a table by week, month or year, the newest first: what
 * was to be worked, what was off, what was worked, the difference and the
 * balance at the end of each row. A week opens into its days; corrections are
 * rows of their own, so the balance never moves without a reason.
 */
export function BalanceLedger({
  balance,
  grouping,
  year,
  today,
}: {
  balance: Balance;
  grouping: Grouping;
  /** The year shown by week or month; ignored by year. */
  year: string;
  today: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const flagged = new Set(balance.withoutTime.map((day) => day.day));
  const counted = (correction: BalanceCorrection) =>
    correction.day >= balance.start.firstDay && correction.day <= balance.through;
  const days = grouping === "year" ? balance.days : balance.days.filter((day) => day.day.startsWith(year));
  const periods = periodsOf(days, balance.corrections.filter(counted), grouping).reverse();
  const max = Math.max(0, ...periods.map((period) => Math.abs(period.workMinutes)));
  const startYear = balance.start.firstDay.slice(0, 4);
  const balanceAt = (day: string) => balance.days.find((counted) => counted.day === day)?.balanceMinutes ?? 0;
  const ongoing = (period: Period) => period.to === balance.through && periodKeyHas(period, today, grouping);
  const yearDone = grouping !== "year" && balance.through.slice(0, 4) > year;

  const label = grouping === "week" ? "Week" : grouping === "month" ? year : "Year";
  return (
    <table className="w-full border-collapse text-[11.5px]">
      <thead>
        <tr className="border-b text-[10.5px] text-muted-foreground">
          <th className="px-2 py-1.5 text-left font-medium">{label}</th>
          <th className="px-2 py-1.5 text-right font-medium">Target</th>
          <th className="px-2 py-1.5 text-right font-medium">Time off</th>
          <th className="px-2 py-1.5 text-right font-medium">Worked</th>
          <th className="px-2 py-1.5 text-right font-medium">Difference</th>
          <th className="px-2 py-1.5 text-right font-medium">Balance</th>
        </tr>
      </thead>
      <tbody className="[&>tr]:border-b [&>tr]:border-border/60">
        {yearDone && periods.length > 0 && (
          <tr className="font-semibold">
            <td className="px-2 py-1.5 text-left">Carried into {Number(year) + 1}</td>
            <td className={CELL}>{formatHours(sum(periods, (period) => period.targetMinutes))}</td>
            <td className={CELL}>{formatHours(sum(periods, (period) => period.offMinutes))}</td>
            <td className={CELL}>{formatHours(sum(periods, (period) => period.workedMinutes))}</td>
            <td className={CELL}>{formatBalance(sum(periods, (period) => period.workMinutes))}</td>
            <td className={CELL}>{formatBalance(periods[0]!.balanceMinutes)}</td>
          </tr>
        )}
        {periods.map((period) => {
          const expandable = grouping === "week";
          const isOpen = expandable && open === period.key;
          return (
            <Fragment key={period.key}>
              {[...period.corrections].reverse().map((correction) => (
                <CorrectionRow key={correction.id} correction={correction} balanceAfter={balanceAt(correction.day)} />
              ))}
              <tr
                className={cn(expandable && "cursor-pointer hover:bg-muted/50")}
                onClick={expandable ? () => setOpen(isOpen ? null : period.key) : undefined}
                aria-expanded={expandable ? isOpen : undefined}
              >
                <td className="px-2 py-1.5 text-left">
                  <span className="inline-flex items-center gap-1">
                    {expandable &&
                      (isOpen ? (
                        <ChevronDown className="size-3 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="size-3 text-muted-foreground" />
                      ))}
                    {period.label}
                    {ongoing(period) && (
                      <span className="ml-1 rounded-full border px-1.5 text-[10px] text-muted-foreground">so far</span>
                    )}
                  </span>
                </td>
                <td className={CELL}>{formatHours(period.targetMinutes)}</td>
                <td className={CELL}>
                  {period.offMinutes > 0 ? formatHours(period.offMinutes) : <span className="text-muted-foreground">0h</span>}
                </td>
                <td className={CELL}>{formatHours(period.workedMinutes)}</td>
                <td className={CELL}>
                  <span className="inline-flex items-center justify-end gap-1.5">
                    {formatBalance(period.workMinutes)}
                    <Bar minutes={period.workMinutes} max={max} />
                  </span>
                </td>
                <td className={CELL}>{formatBalance(period.balanceMinutes)}</td>
              </tr>
              {isOpen &&
                period.days
                  .filter((day) => day.targetMinutes > 0 || day.workedMinutes > 0)
                  .map((day) => <DayRow key={day.day} day={day} today={today} flagged={flagged.has(day.day)} />)}
            </Fragment>
          );
        })}
        <tr className="bg-primary/[0.04] text-muted-foreground">
          {grouping === "year" || year === startYear ? (
            <td colSpan={5} className="px-2 py-1.5 text-left">
              Started {formatDate(balance.start.firstDay)}
              {balance.start.note !== null && ` · ${balance.start.note}`}
            </td>
          ) : (
            <td colSpan={5} className="px-2 py-1.5 text-left">
              Carried in from {Number(year) - 1}
            </td>
          )}
          <td className={CELL}>
            {formatBalance(grouping === "year" || year === startYear ? balance.start.openingMinutes : balanceBefore(balance, `${year}-01-01`))}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

const sum = (periods: ReadonlyArray<Period>, pick: (period: Period) => number) =>
  periods.reduce((total, period) => total + pick(period), 0);

/** Whether `day` lies in the period starting at `period.key`. */
const periodKeyHas = (period: Period, day: string, grouping: Grouping): boolean =>
  grouping === "week"
    ? day >= period.key && day <= addDays(period.key, 6)
    : grouping === "month"
      ? day.slice(0, 7) === period.key.slice(0, 7)
      : day.slice(0, 4) === period.key.slice(0, 4);
