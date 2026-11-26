import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { targetMinutesOn } from "@linday/shared";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBalance, useWorkedToday } from "@/atoms/balance";
import { commandFn } from "@/atoms/data";
import { useTimeOff, useWorkSchedules } from "@/atoms/schedule";
import { useToday } from "@/atoms/today";
import type { BalanceData } from "@/data/Reads";
import { type Balance, balanceWord, formatBalance, type Grouping, yearsOf } from "@/lib/balance";
import { formatDate, formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BalanceChart } from "./BalanceChart";
import { BalanceLedger } from "./BalanceLedger";
import { BalanceStartForm } from "./BalanceStartForm";
import { ReadHistoryButton } from "./ReadHistoryButton";

/** A row of choices of which one is on. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn(
            "rounded px-2 py-0.5 text-[11px]",
            value === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

type Range = "start" | "year" | "weeks";

/** Today against its hours, and what it does to the balance once it is counted after midnight. */
function TodayLine({ worked, target, balance }: { worked: number; target: number; balance: number }) {
  const hours = (
    <>
      Today: <b className="tabular-nums text-foreground">{formatHours(worked)}</b> of {formatHours(target)}
    </>
  );
  if (worked < target) {
    return (
      <span>
        {hours} so far. Today counts after midnight: stopping now would make the balance{" "}
        <b className="tabular-nums text-foreground">{formatBalance(balance + worked - target)}</b>, finishing today's hours keeps it at{" "}
        {formatBalance(balance)}.
      </span>
    );
  }
  return (
    <span>
      {hours}
      {worked > target ? `, ${formatHours(worked - target)} over` : ", done"}. After midnight the balance becomes{" "}
      <b className="tabular-nums text-foreground">{formatBalance(balance + worked - target)}</b>.
    </span>
  );
}

/**
 * The overtime balance in Review: the number through yesterday, today on its
 * own line, what needs a look, the balance over time and the table of weeks,
 * months or years. Without a start it asks where the balance starts.
 */
export function BalanceView() {
  const state = useBalance();
  if (state._tag === "Loading") {
    return <div className="flex h-40 items-center justify-center text-[13px] text-muted-foreground">Loading...</div>;
  }
  if (state._tag === "Failed") {
    return <div className="flex h-40 items-center justify-center text-[13px] text-destructive">The balance could not be loaded.</div>;
  }
  if (state._tag === "Unset") return <Setup data={state.data} />;
  return <Ready data={state.data} balance={state.balance} />;
}

function Setup({ data }: { data: BalanceData }) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      <h2 className="text-[14px] font-semibold">Start your balance</h2>
      <p className="mb-4 mt-1 text-[12px] text-muted-foreground">
        linday adds up what you worked against your work schedule, less time off, and shows how many hours you are over or
        short. It needs a day to start from and what you stood at then.
      </p>
      <BalanceStartForm data={data} />
    </div>
  );
}

function Ready({ data, balance }: { data: BalanceData; balance: Balance }) {
  const today = useToday();
  const navigate = useNavigate();
  const versions = useWorkSchedules();
  const timeOff = useTimeOff();
  const runCommand = useAtomSet(commandFn);
  const [range, setRange] = useState<Range>("start");
  const [grouping, setGrouping] = useState<Grouping>("week");
  const years = yearsOf(balance.days);
  const [year, setYear] = useState(years[0] ?? today.slice(0, 4));
  const [editingStart, setEditingStart] = useState(false);

  const todayTarget = targetMinutesOn(versions, today, timeOff);
  const todayWorked = useWorkedToday(data);
  const counted = balance.days.filter((day) => day.scheduledMinutes > 0);
  const total = (pick: (day: (typeof balance.days)[number]) => number) => balance.days.reduce((sum, day) => sum + pick(day), 0);

  const chartDays =
    range === "start"
      ? balance.days
      : range === "year"
        ? balance.days.filter((day) => day.day.startsWith(today.slice(0, 4)))
        : balance.days.filter((day) => day.day >= addDays(today, -84));

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-1.5 text-[11px] text-muted-foreground">
            Balance through {balance.days.length === 0 ? "the start" : formatDate(balance.through)}
          </p>
          <p className="text-[32px] font-semibold leading-none tracking-tight tabular-nums" aria-label="Balance">
            {formatBalance(balance.minutes)}
            <span className="ml-1.5 text-[13px] font-medium tracking-normal text-muted-foreground">{balanceWord(balance.minutes)}</span>
          </p>
        </div>
        <dl className="grid grid-cols-4 gap-x-5 gap-y-0.5 text-[11px]">
          <dt className="text-muted-foreground">Target</dt>
          <dt className="text-muted-foreground">Time off</dt>
          <dt className="text-muted-foreground">Worked</dt>
          <dt className="text-muted-foreground">Working days</dt>
          <dd className="text-[12px] font-semibold tabular-nums">{formatHours(total((day) => day.targetMinutes))}</dd>
          <dd className="text-[12px] font-semibold tabular-nums">{formatHours(total((day) => day.offMinutes))}</dd>
          <dd className="text-[12px] font-semibold tabular-nums">{formatHours(total((day) => day.workedMinutes))}</dd>
          <dd className="text-[12px] font-semibold tabular-nums">{counted.length}</dd>
        </dl>
      </div>

      {todayTarget > 0 || todayWorked > 0 ? (
        <p className="-mt-1 flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <span className="size-1.5 shrink-0 rounded-full bg-primary" />
          <TodayLine worked={todayWorked} target={todayTarget} balance={balance.minutes} />
        </p>
      ) : null}

      {balance.unknown !== null && (
        <div role="alert" className="flex gap-2.5 rounded-lg border border-short/30 bg-short/[0.06] px-3 py-2.5 text-[12px]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-short" />
          <div className="flex flex-1 flex-col gap-1.5">
            <p>
              linday knows your time from <b>{formatDate(balance.unknown.knownFrom)}</b>. The {balance.unknown.workdays} working{" "}
              {balance.unknown.workdays === 1 ? "day" : "days"} before count as{" "}
              <b className="tabular-nums">{formatBalance(balance.unknown.minutes)} short</b>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {data.everhour && (
                <ReadHistoryButton from={balance.start.firstDay} to={addDays(balance.unknown.knownFrom, -1)} />
              )}
              <Button variant="ghost" size="sm" className="h-7 px-2 text-[12px]" onClick={() => setEditingStart(true)}>
                Change the start
              </Button>
            </div>
          </div>
        </div>
      )}
      {editingStart && (
        <div className="rounded-lg border bg-card p-4">
          <BalanceStartForm data={data} onDone={() => setEditingStart(false)} onCancel={() => setEditingStart(false)} />
        </div>
      )}

      {balance.withoutTime.length > 0 && (
        <div className="flex gap-2.5 rounded-lg border border-short/30 bg-short/[0.06] px-3 py-2.5 text-[12px]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-short" />
          <div className="flex flex-1 flex-col gap-1.5">
            <p>
              <b>
                {balance.withoutTime.length === 1
                  ? "1 working day has"
                  : `${balance.withoutTime.length} working days have`}{" "}
                no time and no time off.
              </b>{" "}
              A holiday or sick day missing in Everhour?
            </p>
            <ul aria-label="Days without time" className="flex flex-col gap-1">
              {balance.withoutTime.slice(0, 3).map((day) => (
                <li key={day.day} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-40">
                    {formatDay(day.day, today)} counts as{" "}
                    <b className="tabular-nums">{formatBalance(-day.targetMinutes)}</b>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => navigate({ to: "/today/$date", params: { date: day.day } })}
                  >
                    Open day
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => runCommand({ _tag: "SetDayChecked", day: day.day, checked: true })}
                  >
                    It's right
                  </Button>
                </li>
              ))}
            </ul>
            {balance.withoutTime.length > 3 && (
              <p className="text-muted-foreground">And {balance.withoutTime.length - 3} more, in the table below.</p>
            )}
          </div>
        </div>
      )}

      <section aria-label="Balance over time">
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <h3 className="text-[12px] font-semibold">Balance over time</h3>
          <span className="flex items-center gap-3 text-[10.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-0.5 w-2.5 bg-over" /> over
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-0.5 w-2.5 bg-short" /> short
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="time-off-hatch inline-block h-2 w-3 rounded-[2px] border" /> time off
            </span>
          </span>
          <span className="ml-auto">
            <Segmented
              label="Chart range"
              value={range}
              onChange={setRange}
              options={[
                ["start", "Since start"],
                ["year", "This year"],
                ["weeks", "12 weeks"],
              ]}
            />
          </span>
        </div>
        <BalanceChart days={chartDays} today={today} />
      </section>

      <section aria-label="Balance by period" className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <Segmented
            label="Group by"
            value={grouping}
            onChange={setGrouping}
            options={[
              ["week", "Weeks"],
              ["month", "Months"],
              ["year", "Years"],
            ]}
          />
          {grouping !== "year" && years.length > 1 && (
            <Segmented label="Year" value={year} onChange={setYear} options={years.map((y) => [y, y] as const)} />
          )}
        </div>
        {balance.days.length === 0 ? (
          <p className="px-3 py-4 text-[12px] text-muted-foreground">
            Nothing counted yet: the first day is {formatDate(balance.start.firstDay)}, and a day counts once it is over.
          </p>
        ) : (
          <BalanceLedger balance={balance} grouping={grouping} year={year} today={today} />
        )}
      </section>
    </div>
  );
}
