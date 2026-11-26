import { useCallback, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scheduledMinutesOn } from "@linday/shared";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, TreePalm } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EverhourTaskSearch } from "@/components/todo/EverhourTaskPicker";
import { chooseEverhourTaskFn, resolveEverhourDayFn, syncEverhourFn } from "@/atoms/everhour";
import { linearKeysAtom } from "@/atoms/linear";
import { useTimeOff, useWorkSchedules } from "@/atoms/schedule";
import type { EverhourAttention, EverhourConnection } from "@/integrations/everhour/EverhourSync";
import { type EverhourDay, type EverhourStatus, type EverhourTimer, mondayOf } from "@/integrations/everhour/status";
import {
  formatClock,
  formatDay,
  formatDuration,
  formatMinutes,
  formatMs,
  formatShortDate,
  formatWeekday,
  localDayOf,
} from "@/lib/format";
import { formatHours, weekTargetMinutes } from "@/lib/schedule";
import { dayOffLabel, dayOffOn } from "@/lib/timeOff";
import { cn } from "@/lib/utils";

const NO_KEYS: ReadonlyMap<string, string> = new Map();

/** Everhour's own timesheet, for what linday does not show. */
const EVERHOUR_URL = "https://app.everhour.com/#/time";

interface PanelProps {
  readonly connection: EverhourConnection;
  readonly status: EverhourStatus;
  readonly attention: EverhourAttention;
  /** The last sync's error is one the user has to fix (not Everhour being unreachable). */
  readonly problem: boolean;
  readonly today: string;
  readonly now: number;
  /** Seconds of the running Everhour timer that count for today. */
  readonly liveS: number;
  /** Called when a link in the panel leaves the page, to close the popover. */
  readonly onNavigate: () => void;
}

/**
 * The details behind the Everhour pill: the connection, what Everhour's timer
 * does, the week's totals there, what needs the user, and what is on its way.
 */
export function EverhourPanel({ connection, status, attention, problem, today, now, liveS, onNavigate }: PanelProps) {
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  return (
    <div className="flex flex-col divide-y">
      <Connection connection={connection} problem={problem} today={today} onNavigate={onNavigate} />
      <TimerBlock timer={status.timer} reachable={status.reachable} now={now} onNavigate={onNavigate} />
      <Week week={status.week} today={today} liveS={liveS} />
      {attention.refused.length + attention.unmatched.length > 0 && (
        <NeedsYou attention={attention} keys={keys} today={today} onNavigate={onNavigate} />
      )}
      {status.toSendS > 0 && (
        <p className="flex items-center gap-2 px-3.5 py-2.5 text-[11.5px] text-muted-foreground">
          <RefreshCw className="size-3 shrink-0" />
          {status.reachable
            ? `${formatMinutes(status.toSendS)} goes with the next sync.`
            : `${formatMinutes(status.toSendS)} is kept here and sent once Everhour can be reached.`}
        </p>
      )}
      <Footer elsewhere={attention.elsewhere} today={today} onNavigate={onNavigate} />
    </div>
  );
}

function Connection({
  connection,
  problem,
  today,
  onNavigate,
}: Pick<PanelProps, "connection" | "problem" | "today" | "onNavigate">) {
  const sync = useAtomSet(syncEverhourFn, { mode: "promise" });
  const [syncing, setSyncing] = useState(false);
  const handleSync = useCallback(async () => {
    setSyncing(true);
    try {
      await sync();
    } finally {
      setSyncing(false);
    }
  }, [sync]);

  const at = connection.lastSyncAtMs;
  const synced =
    at === null
      ? "Not synced yet"
      : `Synced ${localDayOf(at) === today ? "" : `${formatShortDate(at)}, `}${formatClock(at)}`;

  return (
    <div className="flex flex-col gap-2 px-3.5 py-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate">
          <span className="text-[13px] font-semibold text-foreground">Everhour</span>{" "}
          <span className="text-muted-foreground">{connection.teamName}</span>
        </p>
        <span className="shrink-0 tabular-nums text-muted-foreground">{synced}</span>
        <Button
          variant="outline"
          size="icon"
          className="size-7 [&_svg]:size-3"
          aria-label="Sync with Everhour now"
          title="Sync now"
          onClick={handleSync}
          disabled={syncing}
        >
          <RefreshCw className={cn(syncing && "animate-spin")} />
        </Button>
      </div>
      {connection.lastError !== null && (
        <p className={problem ? "text-destructive" : "text-muted-foreground"}>
          {connection.lastError}{" "}
          {problem && (
            <Link to="/settings" onClick={onNavigate} className="underline">
              Open Settings
            </Link>
          )}
        </p>
      )}
    </div>
  );
}

function TimerBlock({
  timer,
  reachable,
  now,
  onNavigate,
}: {
  timer: EverhourTimer;
  reachable: boolean;
  now: number;
  onNavigate: () => void;
}) {
  if (timer._tag === "Idle") {
    return <p className="px-3.5 py-3 text-muted-foreground">No timer running.</p>;
  }
  if (timer._tag === "Stopping") {
    return (
      <p className="px-3.5 py-3 text-muted-foreground">
        {reachable
          ? "Stopping Everhour's timer..."
          : "Everhour's timer still runs. It is stopped, and the extra time taken back, once Everhour can be reached."}
      </p>
    );
  }

  const task = (
    <Link
      to="/todo/$id"
      params={{ id: timer.taskId }}
      onClick={onNavigate}
      className="min-w-0 flex-1 truncate font-medium text-foreground hover:underline"
    >
      {timer.title}
    </Link>
  );

  if (timer._tag === "Running") {
    return (
      <div className="flex flex-col gap-1 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="size-2 shrink-0 rounded-full bg-green-500 ring-[3px] ring-green-500/20" />
          <span className="flex-1 text-[11px] font-medium text-muted-foreground">Timer running in Everhour</span>
          <span className="tabular-nums text-muted-foreground">since {formatClock(timer.sinceMs)}</span>
        </div>
        <div className="flex items-baseline gap-2">
          {task}
          <span className="shrink-0 font-semibold tabular-nums">{formatMs(Math.max(0, now - timer.sinceMs))}</span>
        </div>
        {timer.everhourTaskName !== null && (
          <p className="truncate text-[11.5px] text-muted-foreground">Books to {timer.everhourTaskName}</p>
        )}
      </div>
    );
  }

  const waits = timer._tag === "LindayOnly" && timer.why === "unmatched";
  return (
    <div className="flex flex-col gap-1 px-3.5 py-3">
      <div className="flex items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", waits ? "bg-amber-500" : "bg-muted-foreground/40")} />
        <span className="flex-1 text-[11px] font-medium text-muted-foreground">
          {timer._tag === "Starting" && reachable ? "Starting Everhour's timer..." : "Timer runs in linday only"}
        </span>
      </div>
      <div className="flex items-baseline gap-2">{task}</div>
      <p className="text-[11.5px] text-muted-foreground">
        {timer._tag === "Starting"
          ? reachable
            ? "Everhour's timer starts on the same task."
            : "Everhour cannot be reached. This run is kept here and sent later."
          : timer.why === "unmatched"
            ? "No Everhour task chosen yet, so this time is not booked."
            : timer.why === "skipped"
              ? "This task is not booked to Everhour."
              : "Everhour's timer does not run for it. Its time is sent when you stop."}
      </p>
      {waits && <ChooseTask taskId={timer.taskId} />}
    </div>
  );
}

/**
 * Everhour's totals of the week as bars against the hours of the work
 * schedule (the dashed marks); the running timer counts for today. Time off
 * fills its part of a day's hours as a hatched block, the way Everhour counts
 * it: worked and hatched reaching the mark is a full day.
 */
function Week({ week, today, liveS }: { week: ReadonlyArray<EverhourDay>; today: string; liveS: number }) {
  const schedules = useWorkSchedules();
  const timeOff = useTimeOff();
  const days = week.map((day) => {
    const off = dayOffOn(schedules, day.day, timeOff);
    return {
      ...day,
      seconds: day.day === today ? day.seconds + liveS : day.seconds,
      scheduledS: scheduledMinutesOn(schedules, day.day) * 60,
      off,
      offS: (off?.offMinutes ?? 0) * 60,
    };
  });
  const total = days.reduce((sum, day) => sum + day.seconds, 0);
  const weekTarget = weekTargetMinutes(schedules, mondayOf(today), timeOff);
  // The tallest bar or mark sets the scale; an empty week without hours still needs one.
  const scale = Math.max(1, ...days.map((day) => Math.max(day.seconds + day.offS, day.scheduledS)));
  return (
    <section className="px-3.5 py-3" aria-label="This week in Everhour">
      <div className="flex items-baseline gap-2">
        <h4 className="flex-1 text-[11px] font-medium text-muted-foreground">This week in Everhour</h4>
        <span className="tabular-nums">
          <span className="font-semibold">{formatMinutes(total)}</span>
          {weekTarget > 0 && <span className="text-muted-foreground"> of {formatHours(weekTarget)}</span>}
        </span>
      </div>
      <ol className="mt-2.5 grid gap-2" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((day) => {
          const isToday = day.day === today;
          return (
            <li key={day.day} className="flex flex-col items-center gap-1">
              <span
                className={cn(
                  "flex h-4 items-center gap-1 text-[11px] tabular-nums",
                  isToday ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {day.flagged && (
                  <span className="size-1.5 rounded-full bg-amber-500" title="Something on this day needs you" />
                )}
                {day.off?.fullDay && day.seconds === 0 ? (
                  <TreePalm className="size-[11px]" aria-label={`Day off: ${dayOffLabel(day.off)}`} />
                ) : (
                  day.day <= today && formatMinutes(day.seconds)
                )}
              </span>
              <span className="relative flex h-10 w-full flex-col-reverse border-b">
                {day.scheduledS > 0 && (
                  <span
                    title={`${formatHours(day.scheduledS / 60)} by your work schedule`}
                    className="absolute inset-x-0 border-t border-dashed border-foreground/40"
                    style={{ bottom: `${Math.round((day.scheduledS / scale) * 100)}%` }}
                  />
                )}
                <span
                  className={cn(
                    "w-full shrink-0",
                    day.offS === 0 && "rounded-t-[3px]",
                    isToday ? "bg-primary" : "bg-primary/35",
                  )}
                  style={{ height: `${Math.round((day.seconds / scale) * 100)}%` }}
                />
                {day.off !== null && (
                  <span
                    title={`${dayOffLabel(day.off)}: ${formatHours(day.off.offMinutes)} off`}
                    className="time-off-hatch w-full shrink-0 rounded-t-[3px] bg-foreground/[0.07]"
                    style={{ height: `${Math.round((day.offS / scale) * 100)}%` }}
                  />
                )}
              </span>
              <span className={cn("text-[11px]", isToday ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {isToday ? "Today" : formatWeekday(day.day)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Changes Everhour refused and tasks waiting for an Everhour task, decided in place. */
function NeedsYou({
  attention,
  keys,
  today,
  onNavigate,
}: {
  attention: EverhourAttention;
  keys: ReadonlyMap<string, string>;
  today: string;
  onNavigate: () => void;
}) {
  const resolve = useAtomSet(resolveEverhourDayFn, { mode: "promise" });
  return (
    <section className="px-3.5 py-3">
      <h4 className="text-[11.5px] font-semibold text-amber-800">
        Needs you &middot; {attention.refused.length + attention.unmatched.length}
      </h4>
      <ul className="mt-1 flex flex-col divide-y">
        {attention.refused.map((day) => (
          <li key={`${day.taskId}:${day.day}`} className="flex flex-col gap-1.5 py-2 last:pb-0">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{day.title ?? "Deleted task"}</span>
              <Key value={keys.get(day.taskId)} />
              <span className="shrink-0 text-muted-foreground">{formatDay(day.day, today)}</span>
            </div>
            <p className="text-[11.5px] text-muted-foreground">
              linday {formatMs(day.localMs)}, sent {formatDuration(day.bookedS)}. {day.note}
            </p>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[12px]"
                onClick={() => resolve({ taskId: day.taskId, day: day.day, how: "accept" })}
              >
                Leave it
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-[12px]"
                onClick={() => resolve({ taskId: day.taskId, day: day.day, how: "retry" })}
              >
                Try again
              </Button>
            </div>
          </li>
        ))}
        {attention.unmatched.map((task) => (
          <li key={task.taskId} className="flex flex-col gap-1.5 py-2 last:pb-0">
            <div className="flex items-baseline gap-2">
              <Link
                to="/todo/$id"
                params={{ id: task.taskId }}
                onClick={onNavigate}
                className="min-w-0 flex-1 truncate font-medium text-foreground hover:underline"
              >
                {task.title}
              </Link>
              <Key value={keys.get(task.taskId)} />
            </div>
            <p className="text-[11.5px] text-muted-foreground">
              {formatMs(task.localMs)} on {task.days} {task.days === 1 ? "day" : "days"}, no Everhour task yet.
              {keys.has(task.taskId) && " It is matched by the issue key once the Everhour task exists."}
            </p>
            <ChooseTask taskId={task.taskId} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Key({ value }: { value: string | undefined }) {
  if (value === undefined) return null;
  return <span className="shrink-0 rounded border px-1 text-[11px] text-muted-foreground">{value}</span>;
}

/** Points a task at an Everhour task, or keeps it out of Everhour. */
function ChooseTask({ taskId }: { taskId: string }) {
  const choose = useAtomSet(chooseEverhourTaskFn, { mode: "promise" });
  const [searching, setSearching] = useState(false);
  if (searching) {
    return (
      <EverhourTaskSearch
        onPick={(task) => {
          setSearching(false);
          void choose({ taskId, task });
        }}
        onCancel={() => setSearching(false)}
      />
    );
  }
  return (
    <div className="flex gap-1.5">
      <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={() => setSearching(true)}>
        Choose task
      </Button>
      <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => void choose({ taskId, task: null })}>
        Don't book
      </Button>
    </div>
  );
}

/** Everhour time on tasks linday has none for, folded away, and the ways out. */
function Footer({
  elsewhere,
  today,
  onNavigate,
}: {
  elsewhere: EverhourAttention["elsewhere"];
  today: string;
  onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const seconds = elsewhere.reduce((sum, time) => sum + time.seconds, 0);
  const tasks = new Set(elsewhere.map((time) => time.everhourTaskName)).size;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="bg-background text-[11.5px] text-muted-foreground">
      {elsewhere.length > 0 && (
        <div className="border-b px-3.5 py-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((shown) => !shown)}
            className="flex items-center gap-1 hover:text-foreground"
          >
            <Chevron className="size-3" />
            {formatMinutes(seconds)} on {tasks} other Everhour {tasks === 1 ? "task" : "tasks"}, last 7 days
          </button>
          {open && (
            <ul className="mt-1.5 flex flex-col gap-1 pl-4">
              {elsewhere.map((time) => (
                <li key={`${time.everhourTaskName}:${time.day}`} className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-foreground">{time.everhourTaskName}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatDay(time.day, today)} &middot; {formatDuration(time.seconds)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex items-center gap-3 px-3.5 py-2">
        <Link to="/settings" onClick={onNavigate} className="hover:text-foreground">
          Settings
        </Link>
        <a
          href={EVERHOUR_URL}
          target="_blank"
          rel="noreferrer"
          className="ml-auto flex items-center gap-1 text-foreground hover:underline"
        >
          Open Everhour
          <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  );
}
