import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import { DEFAULT_WORK_SCHEDULE, scheduleOn, WEEKDAYS, type Weekday, type WorkSchedule } from "@linday/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commandsFn } from "@/atoms/data";
import { useWorkSchedules } from "@/atoms/schedule";
import { useToday } from "@/atoms/today";
import { formatDate } from "@/lib/format";
import {
  deleteEffect,
  describePastDays,
  describeSchedule,
  draftOf,
  type EditMode,
  editModeOf,
  nextMonday,
  saveCommands,
  type ScheduleDraft,
  scheduleOf,
  WEEKDAY_LABELS,
  withFullTime,
  withPercent,
  withWeeklyHours,
} from "@/lib/schedule";
import { cn } from "@/lib/utils";

/** The version being added (`original: null`) or changed in the form. */
interface Editing {
  readonly original: WorkSchedule | null;
  /** The earliest version covers every day before the next one, so it has no start day to pick. */
  readonly fromStart: boolean;
  readonly draft: ScheduleDraft;
  /** Whether a change to the version in force also applies to the days that are over. */
  readonly correctPast: boolean;
}

/**
 * The hours worked on each weekday and the usual break. A change is a new
 * version that starts on a day, so the targets of earlier days stay as they
 * were; changing or deleting what covers days that are over has to be asked for.
 */
export function WorkScheduleCard() {
  const today = useToday();
  const saved = useWorkSchedules();
  const runCommands = useAtomSet(commandsFn, { mode: "promise" });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The start day of the version whose deletion waits for a yes. */
  const [deleting, setDeleting] = useState<string | null>(null);

  // While nothing is saved the default applies, shown as the version from the start.
  const versions = saved.length === 0 ? [DEFAULT_WORK_SCHEDULE] : saved;
  const current = scheduleOn(versions, today);

  const open = (next: Editing) => {
    setError(null);
    setDeleting(null);
    setEditing(next);
  };
  const close = () => {
    setError(null);
    setDeleting(null);
    setEditing(null);
  };
  const mode: EditMode =
    editing === null || editing.original === null ? { _tag: "Plain" } : editModeOf(saved, editing.original, today);

  const save = async () => {
    if (editing === null) return;
    const result = scheduleOf(editing.draft);
    if (result._tag === "Invalid") return setError(result.message);
    const plan = saveCommands({
      saved,
      original: editing.original,
      schedule: result.schedule,
      today,
      correctPast: editing.correctPast,
    });
    if (plan._tag === "Invalid") return setError(plan.message);
    try {
      if (plan.commands.length > 0) await runCommands(plan.commands);
      close();
    } catch {
      setError("The schedule could not be saved.");
    }
  };

  const remove = async (version: WorkSchedule) => {
    // Days that are over would change: ask first.
    if (deleting !== version.effectiveFrom && deleteEffect(saved, version, today).past !== null) {
      setError(null);
      return setDeleting(version.effectiveFrom);
    }
    try {
      await runCommands([{ _tag: "DeleteWorkSchedule", effectiveFrom: version.effectiveFrom }]);
      close();
    } catch {
      setError("The version could not be deleted.");
    }
  };

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Work schedule</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        How many hours you work on which days. The day's target, the week view and &ldquo;1d&rdquo; in estimates follow
        it. The usual start and break place the day on the clock for the forecast and the review chart; they never
        change what is tracked. A change starts on a day you pick, so earlier days keep their target.
      </p>

      <ul aria-label="Schedule versions" className="mt-3 divide-y rounded-md border text-[12px]">
        {versions.map((version, index) => (
          <li key={version.effectiveFrom} className="px-3 py-2">
            <div className="flex items-center gap-3">
              <span className="w-40 shrink-0 font-medium text-foreground">
                {index === 0 ? "From the start" : `From ${formatDate(version.effectiveFrom)}`}
              </span>
              <span className="min-w-0 flex-1 text-muted-foreground">{describeSchedule(version)}</span>
              {version === current && versions.length > 1 && (
                <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">Now</span>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[12px]"
                onClick={() =>
                  open({
                    original: version,
                    fromStart: index === 0,
                    draft: draftOf(version),
                    correctPast: false,
                  })
                }
              >
                Edit
              </Button>
              {saved.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[12px] text-muted-foreground"
                  aria-label={`Delete the version ${index === 0 ? "from the start" : `from ${version.effectiveFrom}`}`}
                  onClick={() => void remove(version)}
                >
                  Delete
                </Button>
              )}
            </div>
            {deleting === version.effectiveFrom && (
              <DeleteConfirm
                saved={saved}
                version={version}
                today={today}
                onDelete={() => void remove(version)}
                onKeep={() => setDeleting(null)}
              />
            )}
          </li>
        ))}
      </ul>

      {editing === null ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3 h-8 text-[12px]"
          onClick={() =>
            open({
              original: null,
              fromStart: false,
              draft: { ...draftOf(current), effectiveFrom: nextMonday(today) },
              correctPast: false,
            })
          }
        >
          Change from a day on
        </Button>
      ) : (
        <ScheduleForm
          editing={editing}
          mode={mode}
          today={today}
          error={error}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onCorrectPast={(correctPast) => setEditing({ ...editing, correctPast })}
          onSave={() => void save()}
          onCancel={close}
        />
      )}
      {editing === null && error !== null && (
        <p role="alert" className="mt-2 text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Asks before a version is deleted whose days are partly over, and says what they would follow instead. */
function DeleteConfirm({
  saved,
  version,
  today,
  onDelete,
  onKeep,
}: {
  saved: ReadonlyArray<WorkSchedule>;
  version: WorkSchedule;
  today: string;
  onDelete: () => void;
  onKeep: () => void;
}) {
  const { replacement, past } = deleteEffect(saved, version, today);
  if (past === null) return null;
  return (
    <div role="alertdialog" aria-label="Delete this version?" className="mt-2 flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 text-foreground">
        Deleting this changes past days: {describePastDays(past)} would follow {describeSchedule(replacement)}.
      </p>
      <Button variant="destructive" size="sm" className="h-7 px-2 text-[12px]" onClick={onDelete}>
        Delete version
      </Button>
      <Button variant="ghost" size="sm" className="h-7 px-2 text-[12px]" onClick={onKeep}>
        Keep
      </Button>
    </div>
  );
}

function ScheduleForm({
  editing,
  mode,
  today,
  error,
  onChange,
  onCorrectPast,
  onSave,
  onCancel,
}: {
  editing: Editing;
  mode: EditMode;
  today: string;
  error: string | null;
  onChange: (draft: ScheduleDraft) => void;
  onCorrectPast: (correctPast: boolean) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { draft, fromStart } = editing;
  const result = scheduleOf(draft);
  // The version in force changes from today on, unless the days that are over are corrected too.
  const fromToday = mode._tag === "FromToday" && !editing.correctPast;
  const toggleDay = (weekday: Weekday) =>
    onChange({
      ...draft,
      workdays: draft.workdays.includes(weekday)
        ? draft.workdays.filter((day) => day !== weekday)
        : WEEKDAYS.filter((day) => day === weekday || draft.workdays.includes(day)),
    });
  const pastNote =
    mode._tag === "FromToday"
      ? editing.correctPast
        ? ` This also changes past days: ${describePastDays(mode.past)}.`
        : " The change starts today; earlier days keep their target."
      : mode._tag === "PastOnly"
        ? ` This version covers only past days: saving changes ${describePastDays(mode.past)}.`
        : editing.original === null && draft.effectiveFrom < today
          ? " This also changes the past days from then on."
          : "";

  return (
    <form
      aria-label="Work schedule"
      className="mt-3 flex flex-col gap-3 rounded-md border bg-muted/30 p-3 text-[12px]"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-medium text-foreground">Starts on</span>
          {fromToday ? (
            <span className="flex h-8 items-center text-muted-foreground">Today</span>
          ) : fromStart ? (
            <span className="flex h-8 items-center text-muted-foreground">The start</span>
          ) : (
            <Input
              type="date"
              value={draft.effectiveFrom}
              onChange={(event) => onChange({ ...draft, effectiveFrom: event.target.value })}
              className="h-8 w-40 bg-background text-[12px]"
            />
          )}
        </label>
        {!draft.custom && (
          <>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-foreground">Hours a week</span>
              <Input
                value={draft.weeklyHours}
                onChange={(event) => onChange(withWeeklyHours(draft, event.target.value))}
                placeholder="42"
                className="h-8 w-24 bg-background text-[12px]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-foreground">Workload %</span>
              <Input
                inputMode="decimal"
                value={draft.percentText}
                onChange={(event) => onChange(withPercent(draft, event.target.value))}
                placeholder="80"
                className="h-8 w-16 bg-background text-[12px]"
              />
            </label>
            {draft.percentText.trim() !== "" && (
              <label className="flex flex-col gap-1">
                <span className="font-medium text-foreground">Of a full-time week</span>
                <Input
                  value={draft.fullTimeText}
                  onChange={(event) => onChange(withFullTime(draft, event.target.value))}
                  placeholder="42"
                  className="h-8 w-24 bg-background text-[12px]"
                />
              </label>
            )}
          </>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-medium text-foreground">Usual start</span>
          <Input
            type="time"
            value={draft.startText}
            onChange={(event) => onChange({ ...draft, startText: event.target.value })}
            className="h-8 w-28 bg-background text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium text-foreground">Usual break a day</span>
          <Input
            value={draft.breakText}
            onChange={(event) => onChange({ ...draft, breakText: event.target.value })}
            placeholder="45m"
            className="h-8 w-24 bg-background text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium text-foreground">Break starts at</span>
          <Input
            type="time"
            value={draft.breakStartText}
            onChange={(event) => onChange({ ...draft, breakStartText: event.target.value })}
            className="h-8 w-28 bg-background text-[12px]"
          />
        </label>
      </div>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 font-medium text-foreground">Working days</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((weekday) => {
            const on = draft.workdays.includes(weekday);
            return (
              <div key={weekday} className="flex w-14 flex-col gap-1">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleDay(weekday)}
                  className={cn(
                    "h-8 rounded-md border text-[12px] font-medium",
                    on ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground",
                  )}
                >
                  {WEEKDAY_LABELS[weekday]}
                </button>
                {draft.custom && on && (
                  <Input
                    aria-label={`Hours on ${WEEKDAY_LABELS[weekday]}`}
                    value={draft.dayHours[weekday]}
                    onChange={(event) =>
                      onChange({
                        ...draft,
                        dayHours: {
                          ...draft.dayHours,
                          [weekday]: event.target.value,
                        },
                      })
                    }
                    className="h-8 bg-background px-1.5 text-center text-[12px]"
                  />
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-foreground">
        <input
          type="checkbox"
          checked={draft.custom}
          onChange={(event) => {
            // Start from the even split, so only the days that differ need typing.
            const even = scheduleOf({ ...draft, custom: false });
            const dayHours =
              event.target.checked && even._tag === "Valid" ? draftOf(even.schedule).dayHours : draft.dayHours;
            onChange({ ...draft, custom: event.target.checked, dayHours });
          }}
        />
        Different hours on some days
      </label>

      <p className="text-muted-foreground" aria-live="polite">
        {result._tag === "Valid" ? `${describeSchedule(result.schedule)}.` : result.message}
        {result._tag === "Valid" && pastNote}
      </p>

      {mode._tag === "FromToday" && (
        <label className="flex items-center gap-2 text-foreground">
          <input
            type="checkbox"
            checked={editing.correctPast}
            onChange={(event) => onCorrectPast(event.target.checked)}
          />
          Correct past days too
        </label>
      )}

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="h-8 text-[12px]">
          {mode._tag === "PastOnly" || (mode._tag === "FromToday" && editing.correctPast)
            ? "Correct past days"
            : "Save schedule"}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 text-[12px]" onClick={onCancel}>
          Cancel
        </Button>
        {error !== null && (
          <span role="alert" className="text-destructive">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}
