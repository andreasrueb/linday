import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import type { BalanceCorrection, BalanceStart } from "@linday/shared";
import { BalanceStartForm } from "@/components/balance/BalanceStartForm";
import { Button } from "@/components/ui/button";
import { useBalance } from "@/atoms/balance";
import { commandFn, saveCorrectionFn } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import type { BalanceData } from "@/data/Reads";
import { EARLIEST_DAY, formatBalance, parseBalance, typedDay } from "@/lib/balance";
import { formatDate } from "@/lib/format";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";

const FIELD = "h-7 rounded-md border bg-background px-2 text-[12px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

const describeStart = (start: BalanceStart): string =>
  start.openingMinutes === 0 && start.note === null
    ? `At 0 on ${formatDate(start.firstDay)}`
    : `${formatBalance(start.openingMinutes)} at the end of ${formatDate(addDays(start.firstDay, -1))}${
        start.note === null ? "" : `, from ${start.note}`
      }`;

/**
 * The overtime balance: where it starts, and the corrections that are not
 * tracked time (payouts, a cap at year end, a correction by HR). Time off is
 * not entered here: it comes from its source.
 */
export function BalanceCard() {
  const state = useBalance();
  if (state._tag === "Loading" || state._tag === "Failed") return null;
  return <Card data={state.data} />;
}

function Card({ data }: { data: BalanceData }) {
  const runCommand = useAtomSet(commandFn, { mode: "promise" });
  const [editingStart, setEditingStart] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [editing, setEditing] = useState<BalanceCorrection | "new" | null>(null);

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Balance</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        What you worked against your work schedule, less time off, in hours over or short. It starts on a day and changes
        only through tracked time, time off and the corrections below. Review shows it in full.
      </p>

      <div className="mt-3 rounded-md border text-[12px]">
        <div className="flex items-center gap-3 px-3 py-2">
          <span className="w-24 shrink-0 font-medium text-foreground">Starts</span>
          <span className="min-w-0 flex-1 text-muted-foreground">
            {data.start === null ? "Not started: nothing is counted." : describeStart(data.start)}
          </span>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[12px]" onClick={() => setEditingStart(!editingStart)}>
            {data.start === null ? "Start" : "Edit"}
          </Button>
          {data.start !== null && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12px] text-muted-foreground"
              onClick={() => setConfirmStop(true)}
            >
              Stop counting
            </Button>
          )}
        </div>
        {confirmStop && (
          <div role="alert" className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
            <span className="flex-1">The start goes; corrections and checked days stay for a new start.</span>
            <Button
              variant="destructive"
              size="sm"
              className="h-7 text-[12px]"
              onClick={() => void runCommand({ _tag: "SetBalanceStart", start: null }).then(() => setConfirmStop(false))}
            >
              Stop counting
            </Button>
            <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => setConfirmStop(false)}>
              Keep it
            </Button>
          </div>
        )}
        {editingStart && (
          <div className="border-t p-3">
            <BalanceStartForm data={data} onDone={() => setEditingStart(false)} onCancel={() => setEditingStart(false)} />
          </div>
        )}
      </div>

      <h4 className="mb-1.5 mt-4 text-[12px] font-semibold">Corrections</h4>
      {data.corrections.length > 0 && (
        <ul aria-label="Corrections" className="divide-y rounded-md border text-[12px]">
          {[...data.corrections].reverse().map((correction) => (
            <li key={correction.id} className="px-3 py-1.5">
              {editing !== null && editing !== "new" && editing.id === correction.id ? (
                <CorrectionForm correction={correction} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex items-center gap-3">
                  <span className="w-36 shrink-0 tabular-nums">{formatDate(correction.day)}</span>
                  <span className="min-w-0 flex-1">
                    {correction.note}
                    {data.start !== null && correction.day < data.start.firstDay && (
                      <span className="text-muted-foreground"> · before the start, not counted</span>
                    )}
                  </span>
                  <span className="tabular-nums">{formatBalance(correction.minutes)}</span>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-[12px]" onClick={() => setEditing(correction)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[12px] text-muted-foreground"
                    aria-label={`Delete the correction ${correction.note}`}
                    onClick={() => void runCommand({ _tag: "DeleteBalanceCorrection", id: correction.id })}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing === "new" ? (
        <div className="mt-2 rounded-md border px-3 py-2">
          <CorrectionForm correction={null} onDone={() => setEditing(null)} />
        </div>
      ) : (
        <Button variant="outline" size="sm" className="mt-2 h-8 text-[12px]" onClick={() => setEditing("new")}>
          Add a correction
        </Button>
      )}
    </div>
  );
}

/** A correction's day, hours (signed) and reason. */
function CorrectionForm({ correction, onDone }: { correction: BalanceCorrection | null; onDone: () => void }) {
  const today = useToday();
  const save = useAtomSet(saveCorrectionFn, { mode: "promise" });
  const [day, setDay] = useState(correction?.day ?? today);
  const [hours, setHours] = useState(correction === null ? "" : formatBalance(correction.minutes));
  const [note, setNote] = useState(correction?.note ?? "");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const correctionDay = typedDay(day, "9999-12-31");
    if (correctionDay === null) return setError("Enter the day as a full date.");
    const minutes = parseBalance(hours);
    if (minutes === null || minutes === 0) return setError("Enter the hours to add or take off, e.g. -20h or +1h 30m.");
    if (note.trim() === "") return setError("Say why, e.g. \"Paid out with the March salary\".");
    try {
      await save({ id: correction?.id, day: correctionDay, minutes, note: note.trim() });
      onDone();
    } catch {
      setError("The correction could not be saved.");
    }
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <input type="date" aria-label="Day of the correction" min={EARLIEST_DAY} value={day} onChange={(event) => setDay(event.target.value)} className={FIELD} />
        <input
          aria-label="Hours"
          placeholder="-20h"
          value={hours}
          onChange={(event) => setHours(event.target.value)}
          className={cn(FIELD, "w-24")}
        />
        <input
          aria-label="Reason"
          placeholder="Paid out with the March salary"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className={cn(FIELD, "min-w-56 flex-1")}
        />
        <Button type="submit" size="sm" className="h-7 text-[12px]">
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 text-[12px]" onClick={onDone}>
          Cancel
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
