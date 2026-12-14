import { expect, test } from "bun:test";
import * as Router from "effect/ui/Router";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { localTimeToMs } from "@/lib/time";
import { DAY, NINE, TOMORROW } from "../board/testBoard";
import { CreateTask, RunCommand } from "../io/tasks";
import { CreateTaskDialog, CreateTaskDialogEvents } from "./CreateTaskDialog";
import { EverhourStatus } from "./EverhourStatus";
import { TimelineButton, TimelineButtonEvents } from "./TimelineButton";
import { AppRoute } from "../app/routes";
import { TopBarEvents, TopBarNoDeps } from "./TopBar";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const MINUTE = 60_000;
const NO_KEYS: ReadonlyMap<string, string> = new Map();
const props = { route: AppRoute.Today(), today: DAY, backlogOpen: false, canCreate: true };

/** The bar at 09:00 with an empty backlog, `running` and the task worked on last. */
const bar = (
  running: { readonly taskId: string; readonly title: string; readonly runningSinceMs: number } | null,
  lastWorked: { readonly taskId: string; readonly title: string; readonly endedAtMs: number } | null,
  keys: ReadonlyMap<string, string> = NO_KEYS,
) =>
  Effect.map(HtmlScene.make(TopBarNoDeps, props), (s) =>
    s
      .loaded("backlogCount", 0)
      .loaded("running", running)
      .loaded("keys", keys)
      .loaded("lastWorked", lastWorked)
      // Nothing to show by the clock, nothing reads it.
      .pipe((s) => (running === null && lastWorked === null ? s : s.loaded("now", NINE))),
  );

test("scene: ⌘1 to ⌘3 open the tabs and ⌘B toggles the drawer, also while typing or with a dialog open, but bare keys type", () =>
  run(
    Effect.gen(function* () {
      const s = yield* bar(null, null);
      s.fireDocument("keydown", { key: "2", meta: true }).expectExact(Router.Push);
      expect(s.pending[0]?.command.args).toEqual({ route: AppRoute.Planning() });
      s.resolve(Router.Push, "navigated");

      s.fireDocument("keydown", { key: "3", meta: true, editable: true }).expectExact(Router.Push);
      expect(s.pending[0]?.command.args).toEqual({ route: AppRoute.Review() });
      s.resolve(Router.Push, "navigated");

      s.fireDocument("keydown", { key: "b", meta: true, editable: true }).emitted(TopBarEvents.RequestedToggleBacklog());

      // They work behind a dialog too (the palette, New task).
      s.fireDocument("keydown", { key: "1", meta: true, modal: true }).expectExact(Router.Push);
      expect(s.pending[0]?.command.args).toEqual({ route: AppRoute.Today() });
      s.resolve(Router.Push, "navigated");
      s.fireDocument("keydown", { key: "b", meta: true, modal: true }).emitted(TopBarEvents.RequestedToggleBacklog());

      // A digit or "b" typed into a field is text, and Ctrl is not the app's modifier.
      s.fireDocument("keydown", { key: "2", editable: true }).expectIgnored();
      s.fireDocument("keydown", { key: "b", ctrl: true }).expectIgnored();
    }),
  ));

test("scene: the running timer shows its Linear key and time, read as it changes, and pauses", () =>
  run(
    Effect.gen(function* () {
      const s = yield* bar(
        { taskId: "t1", title: "Write the report", runningSinceMs: NINE - 5 * MINUTE },
        null,
        new Map([["t1", "ENG-58"]]),
      );
      const timer = HtmlLocator.role("link", { name: "Running timer: Write the report" });
      s.expect(Locator.inside(timer, Locator.text("ENG-58"))).toExist();
      s.expect(Locator.inside(timer, Locator.text("5m"))).toExist();
      expect(s.queryInfo.find((query) => query.name === "now")?.args).toEqual({ since: NINE - 5 * MINUTE });

      s.click(HtmlLocator.role("button", { name: "Pause timer" })).expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "Pause", taskId: "t1" } });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("scene: a timer started at 23:00 and seen at 02:00 shows 1h, as it stopped at midnight", () =>
  run(
    Effect.gen(function* () {
      const zone = DateTime.zoneMakeLocal();
      const s = yield* HtmlScene.make(TopBarNoDeps, props);
      s.loaded("backlogCount", 0)
        .loaded("running", { taskId: "t1", title: "Write the report", runningSinceMs: localTimeToMs(DAY, "23:00", zone)! })
        .loaded("keys", NO_KEYS)
        .loaded("lastWorked", null)
        .loaded("now", localTimeToMs(TOMORROW, "02:00", zone)!);
      const timer = HtmlLocator.role("link", { name: "Running timer: Write the report" });
      s.expect(Locator.inside(timer, Locator.text("1h"))).toExist();
    }),
  ));

test("scene: for an hour after a pause the task is offered to continue", () =>
  run(
    Effect.gen(function* () {
      const s = yield* bar(null, { taskId: "t1", title: "Write the report", endedAtMs: NINE - 10 * MINUTE });
      const offer = HtmlLocator.role("button", { name: "Continue Write the report" });
      s.expect(Locator.inside(offer, Locator.text("paused 10m"))).toExist();
      // Minutes are shown, so the clock is read on the pause's whole minutes, until the offer ends.
      expect(s.queryInfo.find((query) => query.name === "now")?.args).toEqual({
        since: NINE - 10 * MINUTE,
        from: NINE - 9 * MINUTE,
        until: NINE + 50 * MINUTE,
      });

      s.click(offer).expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "Start", taskId: "t1" } });
      s.resolve(RunCommand, undefined);

      // An hour after the pause the offer is gone.
      s.loaded("now", NINE + 50 * MINUTE);
      s.expect(offer).toBeAbsent();
    }),
  ));

/**
 * The items on the right of the bar, in order: an element by its name (label
 * or text), the Everhour status (a child component, not drawn in a Scene) as
 * "Everhour".
 */
const rightSide = (root: Locator.Node): ReadonlyArray<string> => {
  const right = Locator.elements(root).find((node) => node.attrs?.class?.includes("ml-auto") === true);
  return (right?.children ?? []).map((node) => {
    const comp = (node as { readonly component?: unknown }).component;
    return comp === EverhourStatus
      ? "Everhour"
      : comp === TimelineButton
        ? "Timeline"
        : (node.attrs?.["aria-label"] ?? Locator.textOf(node));
  });
};

test("scene: New task comes first on the right of the bar, before the timer, the continue offer, Everhour, Timeline, Backlog and Settings", () =>
  run(
    Effect.gen(function* () {
      const timing = yield* bar({ taskId: "t1", title: "Write report", runningSinceMs: NINE - MINUTE }, null);
      expect(rightSide(timing.root)).toEqual([
        "New task",
        "Running timer: Write report",
        "Pause timer",
        "Everhour",
        "Timeline",
        "Backlog",
        "Settings",
      ]);
      const paused = yield* bar(null, { taskId: "t1", title: "Write report", endedAtMs: NINE - MINUTE });
      expect(rightSide(paused.root)).toEqual([
        "New task",
        "Continue Write report",
        "Everhour",
        "Timeline",
        "Backlog",
        "Settings",
      ]);
    }),
  ));

test("scene: Timeline Details emits RequestedOpenTimeline", () =>
  run(
    Effect.gen(function* () {
      const s = yield* bar(null, null);
      s.childEmit(TimelineButton, TimelineButtonEvents.RequestedOpenDetails()).emitted(TopBarEvents.RequestedOpenTimeline());
    }),
  ));

test("scene: New task creates the task in the backlog", () =>
  run(
    Effect.gen(function* () {
      const s = yield* bar(null, null);
      s.click(HtmlLocator.role("button", { name: "New task" }));
      s.childEmit(CreateTaskDialog, CreateTaskDialogEvents.Submitted({ title: "Write report", estimateMinutes: 30 })).expectExact(
        CreateTask,
      );
      expect(s.pending[0]?.command.args).toEqual({ title: "Write report", estimateMinutes: 30 });
      s.resolve(CreateTask, "t1");
    }),
  ));

test("scene: with Linear connected the bar offers no New task", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TopBarNoDeps, { ...props, canCreate: false });
      s.loaded("backlogCount", 0).loaded("running", null).loaded("keys", NO_KEYS).loaded("lastWorked", null);
      expect(rightSide(s.root)).toEqual(["Everhour", "Timeline", "Backlog", "Settings"]);
    }),
  ));
