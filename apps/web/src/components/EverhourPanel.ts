import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { scheduledMinutesOn } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EverhourAttention, EverhourConnection } from "@/integrations/everhour/model";
import { EverhourTaskRef } from "@/integrations/everhour/plan";
import { EverhourStatus } from "@/integrations/everhour/status";
import { mondayOf } from "@/lib/time";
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
import { ChooseEverhourTask, ResolveEverhourDay, SyncEverhour } from "../io/everhour";
import { GetLinearKeys } from "../io/linear";
import { GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { AppRoute } from "../app/routes";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, TreePalm } from "../ui/icons";
import { ReadHistoryButton } from "./ReadHistoryButton";
import { EverhourTaskSearch } from "./EverhourTaskSearch";

/** Everhour's own timesheet, for what linday does not show. */
const EVERHOUR_URL = "https://app.everhour.com/#/time";

const NO_KEYS: ReadonlyMap<string, string> = new Map();

type Status = typeof EverhourStatus.Type;
type Attention = typeof EverhourAttention.Type;
type Timer = Status["timer"];

// ---------------------------------------------------------------------------
// Choosing a task's Everhour task, or keeping it out of Everhour.
// ---------------------------------------------------------------------------

const ChooseTaskMessage = UiSchema.TaggedEnum({
  ClickedChoose: {},
  ClickedDontBook: {},
  PickedTask: { task: EverhourTaskRef },
  CancelledSearch: {},
});
export type ChooseTaskMessage = typeof ChooseTaskMessage.Type;

/** Points a task at an Everhour task, or keeps it out of Everhour. */
const ChooseTaskNoDeps = Html.component({
  name: "ChooseTask",
  props: Schema.Struct({ taskId: Schema.String }),
  model: Schema.Struct({ searching: Schema.Boolean }),
  message: ChooseTaskMessage,
}).make({
  init: () => ({ searching: false }),
  update: {
    ClickedChoose: ($) => $.evolve({ searching: true }),
    ClickedDontBook: ($) => $.run(ChooseEverhourTask.make({ taskId: $.props.taskId, task: null })),
    PickedTask: ($, { task }) => $.evolve({ searching: false }).run(ChooseEverhourTask.make({ taskId: $.props.taskId, task })),
    CancelledSearch: ($) => $.evolve({ searching: false }),
  },
  view: (h, { searching }) =>
    searching
      ? EverhourTaskSearch(h, {
          props: {},
          onEmit: {
            Picked: ({ task }) => ChooseTaskMessage.PickedTask({ task }),
            Cancelled: () => ChooseTaskMessage.CancelledSearch(),
          },
        })
      : h.div
          .class("flex gap-1.5")
          .children(
            Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
              .on("click", ChooseTaskMessage.ClickedChoose())
              .children("Choose task"),
            Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
              .on("click", ChooseTaskMessage.ClickedDontBook())
              .children("Don't book"),
          ),
});

const ChooseTask = ChooseTaskNoDeps.pipe(Component.provide(ChooseEverhourTask.layer));

// ---------------------------------------------------------------------------
// The panel.
// ---------------------------------------------------------------------------

const EverhourPanelMessage = UiSchema.TaggedEnum({
  ClickedSync: {},
  ClickedLink: {},
  ClickedResolve: { taskId: Schema.String, day: Schema.String, how: Schema.Literals(["accept", "retry"]) },
  ClickedElsewhere: {},
});
export type EverhourPanelMessage = typeof EverhourPanelMessage.Type;

/** `Navigated`: a link in the panel leaves the page; the popover closes. */
const EverhourPanelEvents = UiSchema.TaggedEnum({ Navigated: {} });

const EverhourPanelDef = Html.component({
  name: "EverhourPanel",
  props: Schema.Struct({
    connection: EverhourConnection,
    status: EverhourStatus,
    attention: EverhourAttention,
    /** The last sync's error is one the user has to fix (not Everhour being unreachable). */
    problem: Schema.Boolean,
    today: Schema.String,
    nowMs: Schema.Number,
    /** Seconds of the running Everhour timer that count for today. */
    liveS: Schema.Number,
  }),
  model: Schema.Struct({ elsewhereOpen: Schema.Boolean }),
  message: EverhourPanelMessage,
  events: EverhourPanelEvents,
  queries: {
    keys: { query: GetLinearKeys, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
  },
});

type H = Html.H<EverhourPanelMessage>;

const link = (h: H, href: string) => h.a.attr("href", href).on("click", EverhourPanelMessage.ClickedLink());

const taskLink = (h: H, taskId: string, title: string) =>
  link(h, AppRoute.print(AppRoute.Task({ params: { id: taskId } })))
    .class("min-w-0 flex-1 truncate font-medium text-foreground hover:underline")
    .children(title);

const issueKey = (h: H, value: string | undefined) =>
  value === undefined
    ? h.text("")
    : h.span.class("shrink-0 rounded border px-1 text-[11px] text-muted-foreground").children(value);

const connectionBlock = (h: H, connection: typeof EverhourConnection.Type, problem: boolean, today: string, syncing: boolean) => {
  const at = connection.lastSyncAtMs;
  const synced =
    at === null ? "Not synced yet" : `Synced ${localDayOf(at) === today ? "" : `${formatShortDate(at)}, `}${formatClock(at)}`;
  return h.div.class("flex flex-col gap-2 px-3.5 py-3").children(
    h.div.class("flex items-center gap-2").children(
      h.p
        .class("min-w-0 flex-1 truncate")
        .children(
          h.span.class("text-[13px] font-semibold text-foreground").children("Everhour"),
          " ",
          h.span.class("text-muted-foreground").children(connection.teamName),
        ),
      h.span.class("shrink-0 tabular-nums text-muted-foreground").children(synced),
      Button(h, { variant: "outline", size: "icon", className: "size-7 [&_svg]:size-3" })
        .attrs({ "aria-label": "Sync with Everhour now", title: "Sync now" })
        .disabled(syncing)
        .on("click", EverhourPanelMessage.ClickedSync())
        .children(Icon(h, RefreshCw, cn(syncing && "animate-spin"))),
    ),
    connection.lastError !== null &&
      h.p
        .class(problem ? "text-destructive" : "text-muted-foreground")
        .children(
          connection.lastError,
          " ",
          problem && link(h, AppRoute.print(AppRoute.Settings())).class("underline").children("Open Settings"),
        ),
  );
};

const timerBlock = (h: H, timer: Timer, reachable: boolean, nowMs: number) => {
  if (timer._tag === "Idle") return h.p.class("px-3.5 py-3 text-muted-foreground").children("No timer running.");
  if (timer._tag === "Stopping") {
    return h.p
      .class("px-3.5 py-3 text-muted-foreground")
      .children(
        reachable
          ? "Stopping Everhour's timer..."
          : "Everhour's timer still runs. It is stopped, and the extra time taken back, once Everhour can be reached.",
      );
  }
  if (timer._tag === "Running") {
    return h.div
      .class("flex flex-col gap-1 px-3.5 py-3")
      .children(
        h.div
          .class("flex items-center gap-2")
          .children(
            h.span.class("size-2 shrink-0 rounded-full bg-green-500 ring-[3px] ring-green-500/20"),
            h.span.class("flex-1 text-[11px] font-medium text-muted-foreground").children("Timer running in Everhour"),
            h.span.class("tabular-nums text-muted-foreground").children(`since ${formatClock(timer.sinceMs)}`),
          ),
        h.div
          .class("flex items-baseline gap-2")
          .children(
            taskLink(h, timer.taskId, timer.title),
            h.span.class("shrink-0 font-semibold tabular-nums").children(formatMs(Math.max(0, nowMs - timer.sinceMs))),
          ),
        timer.everhourTaskName !== null &&
          h.p.class("truncate text-[11.5px] text-muted-foreground").children(`Books to ${timer.everhourTaskName}`),
      );
  }

  const waits = timer._tag === "LindayOnly" && timer.why === "unmatched";
  return h.div
    .class("flex flex-col gap-1 px-3.5 py-3")
    .children(
      h.div
        .class("flex items-center gap-2")
        .children(
          h.span.class(cn("size-2 shrink-0 rounded-full", waits ? "bg-amber-500" : "bg-muted-foreground/40")),
          h.span
            .class("flex-1 text-[11px] font-medium text-muted-foreground")
            .children(timer._tag === "Starting" && reachable ? "Starting Everhour's timer..." : "Timer runs in Linday only"),
        ),
      h.div.class("flex items-baseline gap-2").children(taskLink(h, timer.taskId, timer.title)),
      h.p
        .class("text-[11.5px] text-muted-foreground")
        .children(
          timer._tag === "Starting"
            ? reachable
              ? "Everhour's timer starts on the same task."
              : "Everhour cannot be reached. This run is kept here and sent later."
            : timer.why === "unmatched"
              ? "No Everhour task chosen yet, so this time is not booked."
              : timer.why === "skipped"
                ? "This task is not booked to Everhour."
                : "Everhour's timer does not run for it. Its time is sent when you stop.",
        ),
      waits && ChooseTask(h, { key: `timer:${timer.taskId}`, props: { taskId: timer.taskId } }),
    );
};

/**
 * Everhour's totals of the week as bars against the hours of the work
 * schedule (the dashed marks); the running timer counts for today. Time off
 * fills its part of a day's hours as a hatched block, the way Everhour counts
 * it: worked and hatched reaching the mark is a full day.
 */
const weekBlock = (
  h: H,
  week: Status["week"],
  today: string,
  liveS: number,
  schedules: Parameters<typeof scheduledMinutesOn>[0],
  timeOff: Parameters<typeof weekTargetMinutes>[2],
) => {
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
  return h.section
    .attr("aria-label", "This week in Everhour")
    .class("px-3.5 py-3")
    .children(
      h.div
        .class("flex items-baseline gap-2")
        .children(
          h.h4.class("flex-1 text-[11px] font-medium text-muted-foreground").children("This week in Everhour"),
          h.span
            .class("tabular-nums")
            .children(
              h.span.class("font-semibold").children(formatMinutes(total)),
              weekTarget > 0 && h.span.class("text-muted-foreground").children(` of ${formatHours(weekTarget)}`),
            ),
        ),
      h.ol
        .class("mt-2.5 grid gap-2")
        .style({ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` })
        .children(
          days.map((day) => {
            const isToday = day.day === today;
            return h.li
              .key(day.day)
              .class("flex flex-col items-center gap-1")
              .children(
                h.span
                  .class(
                    cn(
                      "flex h-4 items-center gap-1 text-[11px] tabular-nums",
                      isToday ? "font-semibold text-foreground" : "text-muted-foreground",
                    ),
                  )
                  .children(
                    day.flagged &&
                      h.span.attr("title", "Something on this day needs you").class("size-1.5 rounded-full bg-amber-500"),
                    day.off?.fullDay === true && day.seconds === 0
                      ? Icon(h, TreePalm, "size-[11px]")
                          .attr("aria-label", `Day off: ${dayOffLabel(day.off)}`)
                          .attr("aria-hidden", "false")
                      : day.day <= today && formatMinutes(day.seconds),
                  ),
                h.span.class("relative flex h-10 w-full flex-col-reverse border-b").children(
                  day.scheduledS > 0 &&
                    h.span
                      .attr("title", `${formatHours(day.scheduledS / 60)} by your work schedule`)
                      .class("absolute inset-x-0 border-t border-dashed border-foreground/40")
                      .style({ bottom: `${Math.round((day.scheduledS / scale) * 100)}%` }),
                  h.span
                    .class(cn("w-full shrink-0", day.offS === 0 && "rounded-t-[3px]", isToday ? "bg-primary" : "bg-primary/35"))
                    .style({ height: `${Math.round((day.seconds / scale) * 100)}%` }),
                  day.off !== null &&
                    h.span
                      .attr("title", `${dayOffLabel(day.off)}: ${formatHours(day.off.offMinutes)} off`)
                      .class("time-off-hatch w-full shrink-0 rounded-t-[3px] bg-foreground/[0.07]")
                      .style({ height: `${Math.round((day.offS / scale) * 100)}%` }),
                ),
                h.span
                  .class(cn("text-[11px]", isToday ? "font-semibold text-foreground" : "text-muted-foreground"))
                  .children(isToday ? "Today" : formatWeekday(day.day)),
              );
          }),
        ),
    );
};

/** Changes Everhour refused and tasks waiting for an Everhour task, decided in place. */
const needsYouBlock = (h: H, attention: Attention, keys: ReadonlyMap<string, string>, today: string) =>
  h.section.class("px-3.5 py-3").children(
    h.h4
      .class("text-[11.5px] font-semibold text-amber-800")
      .children(`Needs you · ${attention.differences.length + attention.refused.length + attention.unmatched.length}`),
    h.ul.class("mt-1 flex flex-col divide-y").children(
      attention.differences.map((row) =>
        h.li
          .key(`difference:${row.everhourTaskId}:${row.day}`)
          .class("py-2")
          .children(
            h.div.class("font-medium").children(row.everhourTaskName),
            h.p
              .class("text-[11.5px] text-muted-foreground")
              .children(
                `${formatDay(row.day, today)} · Linday counted ${formatDuration(row.bookedS)} on this task. Everhour last reported ${formatDuration(row.seconds)}.`,
              ),
            h.p
              .class("my-1 text-[11.5px]")
              .children(
                row.localDayS === row.everhourDayS
                  ? `Both day totals are ${formatDuration(row.localDayS)}. Only the task allocation differs.`
                  : `Day totals · Linday ${formatDuration(row.localDayS)}, Everhour ${formatDuration(row.everhourDayS)}.`,
              ),
            ReadHistoryButton(h, { key: `check:${row.day}:${row.everhourTaskId}`, props: { from: row.day, to: row.day } }),
          ),
      ),
      attention.refused.map((day) =>
        h.li
          .key(`${day.taskId}:${day.day}`)
          .class("flex flex-col gap-1.5 py-2 last:pb-0")
          .children(
            h.div
              .class("flex items-baseline gap-2")
              .children(
                h.span.class("min-w-0 flex-1 truncate font-medium text-foreground").children(day.title ?? "Deleted task"),
                issueKey(h, keys.get(day.taskId)),
                h.span.class("shrink-0 text-muted-foreground").children(formatDay(day.day, today)),
              ),
            h.p
              .class("text-[11.5px] text-muted-foreground")
              .children(
                `Linday ${formatMs(day.localMs)}, sent ${formatDuration(day.bookedS)}. ${day.note ?? ""}${
                  day.retryAtMs === null ? "" : " Linday tries again later by itself."
                }`,
              ),
            h.div.class("flex gap-1.5").children(
              Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
                .on("click", EverhourPanelMessage.ClickedResolve({ taskId: day.taskId, day: day.day, how: "accept" }))
                .children("Leave it"),
              Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
                .on("click", EverhourPanelMessage.ClickedResolve({ taskId: day.taskId, day: day.day, how: "retry" }))
                .children("Try again"),
            ),
          ),
      ),
      attention.unmatched.map((task) =>
        h.li
          .key(task.taskId)
          .class("flex flex-col gap-1.5 py-2 last:pb-0")
          .children(
            h.div
              .class("flex items-baseline gap-2")
              .children(taskLink(h, task.taskId, task.title), issueKey(h, keys.get(task.taskId))),
            h.p
              .class("text-[11.5px] text-muted-foreground")
              .children(
                `${formatMs(task.localMs)} on ${task.days} ${task.days === 1 ? "day" : "days"}, no Everhour task yet.`,
                keys.has(task.taskId) && " It is matched by the issue key once the Everhour task exists.",
              ),
            ChooseTask(h, { key: `unmatched:${task.taskId}`, props: { taskId: task.taskId } }),
          ),
      ),
    ),
  );

/** Everhour time on tasks linday has none for, folded away, and the ways out. */
const footerBlock = (h: H, elsewhere: Attention["elsewhere"], today: string, open: boolean) => {
  const seconds = elsewhere.reduce((sum, time) => sum + time.seconds, 0);
  const tasks = new Set(elsewhere.map((time) => time.everhourTaskName)).size;
  return h.div.class("bg-background text-[11.5px] text-muted-foreground").children(
    elsewhere.length > 0 &&
      h.div.class("border-b px-3.5 py-2").children(
        h.button
          .attrs({ type: "button", "aria-expanded": open ? "true" : "false" })
          .class("flex items-center gap-1 hover:text-foreground")
          .on("click", EverhourPanelMessage.ClickedElsewhere())
          .children(
            Icon(h, open ? ChevronDown : ChevronRight, "size-3"),
            `${formatMinutes(seconds)} on ${tasks} other Everhour ${tasks === 1 ? "task" : "tasks"}, last 7 days`,
          ),
        open &&
          h.ul.class("mt-1.5 flex flex-col gap-1 pl-4").children(
            elsewhere.map((time) =>
              h.li
                .key(`${time.everhourTaskName}:${time.day}`)
                .class("flex items-baseline gap-2")
                .children(
                  h.span.class("min-w-0 flex-1 truncate text-foreground").children(time.everhourTaskName),
                  h.span
                    .class("shrink-0 tabular-nums")
                    .children(`${formatDay(time.day, today)} · ${formatDuration(time.seconds)}`),
                ),
            ),
          ),
      ),
    h.div.class("flex items-center gap-3 px-3.5 py-2").children(
      link(h, AppRoute.print(AppRoute.Settings())).class("hover:text-foreground").children("Settings"),
      h.a
        .attrs({ href: EVERHOUR_URL, target: "_blank", rel: "noreferrer" })
        .class("ml-auto flex items-center gap-1 text-foreground hover:underline")
        .children("Open Everhour", Icon(h, ExternalLink, "size-3")),
    ),
  );
};

/**
 * The details behind the Everhour pill: the connection, what Everhour's timer
 * does, the week's totals there, what needs the user, and what is on its way.
 */
const EverhourPanelNoDeps = EverhourPanelDef.make({
  init: () => ({ elsewhereOpen: false }),
  update: {
    ClickedSync: ($) => $.run(SyncEverhour.make()),
    ClickedLink: ($) => $.emit(EverhourPanelEvents.Navigated()),
    ClickedResolve: ($, { taskId, day, how }) => $.run(ResolveEverhourDay.make({ taskId, day, how })),
    ClickedElsewhere: ($) => $.evolve({ elsewhereOpen: (open) => !open }),
  },
  view: (h, { elsewhereOpen }) => {
    const { connection, status, attention, problem, today, nowMs, liveS } = h.props;
    const keys = AsyncResult.getOrElse(h.queries.keys, () => NO_KEYS);
    const schedules = AsyncResult.getOrElse(h.queries.schedules, () => []);
    const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => []);
    return h.div
      .class("flex flex-col divide-y")
      .children(
        connectionBlock(h, connection, problem, today, h.isRunning(SyncEverhour)),
        timerBlock(h, status.timer, status.reachable, nowMs),
        weekBlock(h, status.week, today, liveS, schedules, timeOff),
        attention.differences.length + attention.refused.length + attention.unmatched.length > 0 &&
          needsYouBlock(h, attention, keys, today),
        status.toSendS > 0 &&
          h.p
            .class("flex items-center gap-2 px-3.5 py-2.5 text-[11.5px] text-muted-foreground")
            .children(
              Icon(h, RefreshCw, "size-3 shrink-0"),
              status.reachable
                ? `${formatMinutes(status.toSendS)} goes with the next sync.`
                : `${formatMinutes(status.toSendS)} is kept here and sent once Everhour can be reached.`,
            ),
        footerBlock(h, attention.elsewhere, today, elsewhereOpen),
      );
  },
});

export const EverhourPanel = EverhourPanelNoDeps.pipe(
  Component.provide([
    GetLinearKeys.layer,
    GetWorkSchedules.layer,
    GetTimeOff.layer,
    SyncEverhour.layer,
    ResolveEverhourDay.layer,
  ]),
);
