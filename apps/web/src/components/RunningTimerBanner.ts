import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { dayOf, runningMs } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { RunningTimer } from "@/data/Reads";
import { formatClock, formatMs } from "@/lib/format";
import { localTimeToMs } from "@/lib/time";
import { GetNow } from "../app/clock";
import { GetRunningTimer, RunCommand } from "../io/tasks";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Timer } from "../ui/icons";
import { Input } from "../ui/Input";
import { refusalText } from "@/lib/refusals";

/** A timer running this long was probably forgotten. */
const LONG_RUNNING_MS = 3 * 3_600_000;

const localZone = DateTime.zoneMakeLocal();

/** Each names the running segment by its start, so what was typed for one never carries over to the next. */
export const RunningTimerBannerMessage = UiSchema.TaggedEnum({
  UpdatedStopAt: { since: Schema.Number, stopAt: Schema.String },
  ClickedStopAt: { taskId: Schema.String, since: Schema.Number, atMs: Schema.Number },
  ClickedStopNow: { taskId: Schema.String, since: Schema.Number },
  SucceededPause: {},
  FailedPause: { since: Schema.Number, reason: Schema.String },
});
export type RunningTimerBannerMessage = typeof RunningTimerBannerMessage.Type;

const Draft = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("ForSegment", {
    since: Schema.Number,
    /** The time work really stopped, as typed (H:mm). */
    stopAt: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
]);
type Draft = typeof Draft.Type;

const RunningTimerBannerDef = Html.component({
  name: "RunningTimerBanner",
  model: Schema.Struct({
    /**
     * What was typed and refused for the running segment that started at
     * `since`; shown only while that segment runs.
     */
    draft: Draft,
  }),
  message: RunningTimerBannerMessage,
  queries: {
    running: { query: GetRunningTimer, args: () => ({}) },
    /** Nothing ticks until the timer has run long enough; then its minutes. */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const running = AsyncResult.getOrElse(queries.running, () => null);
        return running === null
          ? undefined
          : { since: running.runningSinceMs, from: running.runningSinceMs + LONG_RUNNING_MS };
      },
    },
  },
  restore: (model) => ({ draft: model.draft._tag === "Empty" ? model.draft : { ...model.draft, error: null } }),
});

/**
 * The running timer when it has run long enough to be offered a stop, else
 * `null`. Its time counts only up to the midnight it stops at.
 */
const longRunning = (running: RunningTimer | null, nowMs: number | null): RunningTimer | null =>
  running !== null && nowMs !== null && runningMs(running.runningSinceMs, nowMs, localZone) >= LONG_RUNNING_MS
    ? running
    : null;

/** Pauses the timer of the segment started at `since`, at `atMs` when given; the message says whether it was refused. */
const pause = (taskId: string, since: number, atMs?: number) =>
  RunCommand.make({ command: { _tag: "Pause", taskId, ...(atMs === undefined ? {} : { atMs }) } }).pipe(
    Command.match({
      onSuccess: () => RunningTimerBannerMessage.SucceededPause(),
      onFailure: (rejected) => RunningTimerBannerMessage.FailedPause({ since, reason: rejected.reason._tag }),
    }),
  );

/** The draft of the segment started at `since`: a draft of an earlier one counts as nothing typed. */
const draftFor = (draft: Draft, since: number) =>
  draft._tag === "ForSegment" && draft.since === since ? draft : { since, stopAt: "", error: null };

const runningTimerBannerView = RunningTimerBannerDef.view((h, { draft }) => {
  const nowMs = AsyncResult.getOrElse(h.queries.now, () => null);
  const running = longRunning(AsyncResult.getOrElse(h.queries.running, () => null), nowMs);
  if (running === null || nowMs === null) return h.text("");
  const since = running.runningSinceMs;
  const { stopAt, error } = draftFor(draft, since);
  const stopAtMs = localTimeToMs(dayOf(running.runningSinceMs, localZone), stopAt, localZone);
  return h.div
    .attr("role", "status")
    .class("flex items-center gap-3 border-b bg-amber-50 px-4 py-2 text-[12px] text-amber-900")
    .children(
      Icon(h, Timer, "h-3.5 w-3.5 shrink-0"),
      h.span(
        `“${running.title}” has been running since ${formatClock(running.runningSinceMs)} (${formatMs(runningMs(since, nowMs, localZone))}).`,
      ),
      h.div.class("ml-auto flex items-center gap-1.5").children(
        Input(h, { className: "h-7 w-16 bg-white px-1 text-[12px]" })
          .attrs({ placeholder: "HH:mm", "aria-label": "Stopped at" })
          .value(stopAt)
          .on("input", ({ value }) => RunningTimerBannerMessage.UpdatedStopAt({ since, stopAt: value })),
        Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
          .disabled(stopAtMs === null)
          .on("click", () =>
            stopAtMs === null
              ? undefined
              : RunningTimerBannerMessage.ClickedStopAt({ taskId: running.taskId, since, atMs: stopAtMs }),
          )
          .children("Stop at"),
        Button(h, { size: "sm", className: "h-7 text-[12px]" })
          .on("click", RunningTimerBannerMessage.ClickedStopNow({ taskId: running.taskId, since }))
          .children("Stop now"),
      ),
      error !== null && h.span.attr("role", "alert").class("text-destructive").children(error),
    );
});

/**
 * Offers to stop a timer that has been running for 3 hours, now or at the
 * time work really stopped (typed as H:mm on the day it started). The clock
 * is read again when the 3 hours are up, so the banner appears on time.
 * What was typed belongs to the segment it was typed for.
 */
export const RunningTimerBannerNoDeps = RunningTimerBannerDef.make({
  init: () => ({ draft: { _tag: "Empty" as const } }),
  update: {
    UpdatedStopAt: ($, { since, stopAt }) =>
      $.evolve({ draft: (draft) => ({ _tag: "ForSegment" as const, ...draftFor(draft, since), stopAt }) }),
    ClickedStopAt: ($, { taskId, since, atMs }) => $.run(pause(taskId, since, atMs)),
    ClickedStopNow: ($, { taskId, since }) => $.run(pause(taskId, since)),
    SucceededPause: ($) => $.evolve({ draft: { _tag: "Empty" as const } }),
    FailedPause: ($, { since, reason }) =>
      $.evolve({
        draft: (draft) => ({
          _tag: "ForSegment" as const,
          ...draftFor(draft, since),
          error: refusalText(reason, "The timer could not be stopped.", {
            InvalidInterval: "Pick a time after the start and not in the future.",
          }),
        }),
      }),
  },
  view: runningTimerBannerView,
});

export const RunningTimerBanner = RunningTimerBannerNoDeps.pipe(
  Component.provide([GetRunningTimer.layer, GetNow.layer, RunCommand.layer]),
);
