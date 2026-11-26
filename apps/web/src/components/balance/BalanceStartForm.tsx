import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import { type BalanceStart, targetMinutesOn } from "@linday/shared";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { commandFn } from "@/atoms/data";
import { useTimeOff, useWorkSchedules } from "@/atoms/schedule";
import { useToday } from "@/atoms/today";
import type { BalanceData } from "@/data/Reads";
import { EARLIEST_DAY, firstKnownDay, formatBalance, parseBalance, typedDay } from "@/lib/balance";
import { formatDate } from "@/lib/format";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ReadHistoryButton } from "./ReadHistoryButton";

type Mode = "firstDay" | "known" | "today";

const FIELD = "h-7 rounded-md border bg-background px-2 text-[12px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The form's start as it was saved, or a guess for a new one. */
const initialOf = (start: BalanceStart | null, today: string, knownFrom: string | null) => {
  if (start === null) {
    return { mode: "firstDay" as Mode, firstDay: knownFrom ?? today, knownDay: addDays(knownFrom ?? today, -1), balanceText: "", note: "" };
  }
  if (start.openingMinutes === 0 && start.note === null) {
    return { mode: "firstDay" as Mode, firstDay: start.firstDay, knownDay: addDays(start.firstDay, -1), balanceText: "", note: "" };
  }
  return {
    mode: "known" as Mode,
    firstDay: start.firstDay,
    knownDay: addDays(start.firstDay, -1),
    balanceText: formatBalance(start.openingMinutes).replace("−", "-"),
    note: start.note ?? "",
  };
};

/**
 * Where the balance starts, in one of three ways: at 0 on a first day, at a
 * balance known on a day (from a payslip or HR), or at 0 today. It warns when
 * the start lies before the time linday knows, since those days would count
 * as not worked, and offers to read them from Everhour or to start later.
 */
export function BalanceStartForm({
  data,
  onDone,
  onCancel,
}: {
  data: BalanceData;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const today = useToday();
  const versions = useWorkSchedules();
  const timeOff = useTimeOff();
  const runCommand = useAtomSet(commandFn, { mode: "promise" });
  const knownFrom = firstKnownDay(data);
  const [form, setForm] = useState(() => initialOf(data.start, today, knownFrom));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A change answers the last problem; saving checks again.
  const update = (next: typeof form) => {
    setError(null);
    setForm(next);
  };

  const yesterday = addDays(today, -1);
  // While a date is typed the field is empty or half done: nothing is computed from it until it is a full date.
  const knownDay = typedDay(form.knownDay, yesterday);
  const firstDay =
    form.mode === "firstDay"
      ? typedDay(form.firstDay, today)
      : form.mode === "known"
        ? knownDay === null
          ? null
          : addDays(knownDay, 1)
        : today;

  // Working days from the start up to the first known one (or yesterday), which would count as not worked.
  const unknownEnd = knownFrom === null ? today : knownFrom < today ? knownFrom : today;
  let unknownDays = 0;
  let unknownMinutes = 0;
  for (let day = firstDay ?? unknownEnd; day < unknownEnd; day = addDays(day, 1)) {
    const target = targetMinutesOn(versions, day, timeOff);
    if (target > 0) {
      unknownDays++;
      unknownMinutes += target;
    }
  }

  const save = async () => {
    setError(null);
    if (firstDay === null) {
      return setError(
        form.mode === "known" ? "Enter the day of the balance as a full date." : "Enter the first day as a full date.",
      );
    }
    let start: BalanceStart;
    if (form.mode === "known") {
      const minutes = parseBalance(form.balanceText);
      if (minutes === null) return setError("Enter the balance in hours, e.g. +18h 30m or -4:15.");
      start = { firstDay, openingMinutes: minutes, note: form.note.trim() === "" ? null : form.note.trim() };
    } else {
      start = { firstDay, openingMinutes: 0, note: null };
    }
    setSaving(true);
    try {
      await runCommand({ _tag: "SetBalanceStart", start });
      onDone?.();
    } catch {
      setError("The start could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const option = (mode: Mode, title: string, text: string, fields?: React.ReactNode) => (
    <div className={cn("border-b px-3 py-2.5 last:border-b-0", form.mode === mode && "bg-primary/[0.04]")}>
      <label className="grid cursor-pointer grid-cols-[16px_1fr] gap-2.5">
        <input
          type="radio"
          name="balance-start"
          checked={form.mode === mode}
          onChange={() => update({ ...form, mode })}
          className="mt-0.5 accent-primary"
        />
        <span>
          <span className="block text-[12px] font-semibold text-foreground">{title}</span>
          <span className="block text-[11.5px] text-muted-foreground">{text}</span>
        </span>
      </label>
      {form.mode === mode && fields !== undefined && <div className="pl-[26px]">{fields}</div>}
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border bg-card">
        {option(
          "firstDay",
          "I started working there on a day",
          "Starts at 0 on your first day. Best when you joined recently and all your time since is known.",
          <span className="mt-2 flex items-center gap-2 text-[12px]">
            <span className="text-muted-foreground">First day</span>
            <input
              type="date"
              aria-label="First day"
              value={form.firstDay}
              min={EARLIEST_DAY}
              max={today}
              onChange={(event) => update({ ...form, firstDay: event.target.value })}
              className={FIELD}
            />
          </span>,
        )}
        {option(
          "known",
          "I know my balance on a day",
          "From your last statement (payslip, HR, year-end report). Counting goes on from the next day.",
          <span className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
            <span className="text-muted-foreground">At the end of</span>
            <input
              type="date"
              aria-label="Day of the known balance"
              value={form.knownDay}
              min={EARLIEST_DAY}
              max={yesterday}
              onChange={(event) => update({ ...form, knownDay: event.target.value })}
              className={FIELD}
            />
            <span className="text-muted-foreground">it was</span>
            <input
              aria-label="Known balance"
              placeholder="+18h 30m"
              value={form.balanceText}
              onChange={(event) => update({ ...form, balanceText: event.target.value })}
              className={cn(FIELD, "w-24")}
            />
            <input
              aria-label="Where the balance comes from"
              placeholder="From (optional), e.g. HR statement"
              value={form.note}
              onChange={(event) => update({ ...form, note: event.target.value })}
              className={cn(FIELD, "min-w-48 flex-1")}
            />
          </span>,
        )}
        {option("today", "Start fresh today", "Starts at 0 today and leaves the past to HR.")}
      </div>

      {unknownDays > 0 && (
        <div role="alert" className="flex gap-2.5 rounded-md border border-short/30 bg-short/[0.06] px-3 py-2.5 text-[12px]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-short" />
          <div className="flex flex-col gap-1.5">
            <p>
              {knownFrom === null ? (
                <>linday knows no time of yours yet.</>
              ) : (
                <>
                  linday knows your time from <b>{formatDate(knownFrom)}</b>.
                </>
              )}{" "}
              The {unknownDays} working {unknownDays === 1 ? "day" : "days"} before would count as{" "}
              <b className="tabular-nums">{formatBalance(-unknownMinutes)} short</b>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {data.everhour && firstDay !== null && firstDay <= yesterday && <ReadHistoryButton from={firstDay} to={yesterday} />}
              {knownFrom !== null && (
                <button
                  type="button"
                  className="text-[12px] text-primary hover:underline"
                  onClick={() => update({ ...form, mode: "known", knownDay: addDays(knownFrom, -1) })}
                >
                  Enter your balance on {formatDate(addDays(knownFrom, -1))} instead
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error !== null && (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel !== undefined && (
          <Button variant="ghost" size="sm" className="h-8 text-[12px]" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" className="h-8 text-[12px]" disabled={saving} onClick={() => void save()}>
          {data.start === null ? "Start balance" : "Save start"}
        </Button>
      </div>
    </div>
  );
}
