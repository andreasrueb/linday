import { expect, test } from "bun:test";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { BoardItem } from "@/data/Reads";
import { FROM_DAY_TYPE, TASK_TYPE } from "../board/drop";
import { MoveOnBoard } from "../io/board";
import { CreateTask } from "../io/tasks";
import { CreateTaskDialog, CreateTaskDialogEvents } from "../components/CreateTaskDialog";
import { board, boardItem, DAY, NINE, TOMORROW, tomorrowsBoard } from "../board/testBoard";
import { AppRoute } from "../app/routes";
import { HoldModal } from "../ui/holdModal";
import { TodayPageNoDeps } from "./TodayPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const column = (name: string) => HtmlLocator.role("region", { name });
const dayName = (name: string) => HtmlLocator.role("button", { name });

/** The page on `initialDay`'s board, loaded at 09:00 with `items` and the Linear key ENG-7 for task a. */
const page = (initialDay: string, items: ReadonlyArray<BoardItem>) =>
  Effect.map(HtmlScene.make(TodayPageNoDeps, { initialDay, today: DAY, canCreate: true }), (s) =>
    s
      .loaded("board", items)
      .loaded("keys", new Map([["a", "ENG-7"]]))
      .loaded("schedules", [])
      .loaded("timeOff", [])
      .loaded("now", NINE + 90_000),
  );

/** The card faded where it was dragged from. */
const faded: Locator.Locator = {
  description: ".drag-source",
  all: (root) => Locator.elements(root).filter((node) => node.attrs?.class?.split(" ").includes("drag-source") === true),
};

const boardArgs = (s: { readonly queryInfo: ReadonlyArray<{ readonly name: string; readonly args: unknown }> }) =>
  s.queryInfo.find((info) => info.name === "board")?.args;

test("scene: each card shows in its column with its key, a drop below the middle of another moves it below, and a click opens it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      s.expect(Locator.inside(column("Todo"), HtmlLocator.label("2 tasks")))
        .toExist()
        .expect(Locator.inside(column("Todo"), Locator.text("ENG-7")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), Locator.text("Task r")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), HtmlLocator.label("in progress")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), Locator.text("1m", { exact: true })))
        .toExist()
        .expect(Locator.inside(column("Done"), Locator.text("Task d")))
        .toExist()
        .expect(Locator.text("1/4 done"))
        .toExist();

      // Dragged from this board, dropped below the middle of b: a goes after b.
      // A move is made at the time last read.
      s.loaded("now", NINE + 120_000);
      s.drop(Locator.text("Task b"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: DAY }, y: 30, height: 40 }).expectExact(
        MoveOnBoard,
      );
      expect(s.pending[0]?.command.args).toEqual({
        day: DAY,
        commands: [{ _tag: "Reorder", taskId: "a", day: DAY, placement: { afterTaskId: "b" } }],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined);

      s.click(Locator.text("Task d")).expectExact(Router.Push);
      expect(s.pending[0]?.command.args).toEqual({ route: AppRoute.Task({ params: { id: "d" } }) });
      s.resolve(Router.Push, "navigated");
    }),
  ));

test("scene: time booked in Everhour on work outside the list shows as done with its note, and is no task of the day's list", () =>
  run(
    Effect.gen(function* () {
      const planning = boardItem("p", 5, { status: "started" });
      const booked: BoardItem = {
        ...planning,
        kind: "worked",
        trackedOnDayMs: 3_600_000,
        task: { ...planning.task, title: "Planning", presence: "booked" },
      };
      const s = yield* page(DAY, [...board, booked]);
      s.expect(Locator.inside(column("Done"), Locator.text("Planning")))
        .toExist()
        .expect(Locator.inside(column("Done"), Locator.text("Booked in Everhour")))
        .toExist()
        .expect(Locator.text("1/4 done"))
        .toExist();
    }),
  ));

test("scene: a gap opens where a dragged card would land, never right by itself, follows the drag and goes with the drop, and the card shows unfaded in its new column", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      const gap = (at?: string) => Locator.attr("data-drop-gap", at);
      s.fire(Locator.text("Task a"), "dragstart", {});
      s.expect(Locator.inside(column("Todo"), faded)).toExist();
      // The upper half of b, right below a: a would stay where it is.
      s.fire(Locator.text("Task b"), "dragenter", {}).fire(Locator.text("Task b"), "dragover", { y: 10, height: 40 });
      s.expect(gap()).toBeAbsent();
      // The lower half of b: below the column's last card.
      s.fire(Locator.text("Task b"), "dragover", { y: 30, height: 40 });
      s.expect(Locator.inside(column("Todo"), gap("end"))).toExist();
      // Over Done's card d, upper half: before d, and Todo closes.
      s.fire(Locator.text("Task d"), "dragenter", {}).fire(Locator.text("Task d"), "dragover", { y: 10, height: 40 });
      s.expect(Locator.inside(column("Done"), gap("d")))
        .toExist()
        .expect(Locator.inside(column("Todo"), gap()))
        .toBeAbsent();

      s.drop(Locator.text("Task d"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: DAY }, y: 10, height: 40 }).expectExact(
        MoveOnBoard,
      );
      expect(s.pending[0]?.command.args).toEqual({
        day: DAY,
        commands: [
          { _tag: "Finish", taskId: "a" },
          { _tag: "Reorder", taskId: "a", day: DAY, placement: { afterTaskId: null } },
        ],
        nowMs: NINE + 90_000,
      });
      // The gap holds until the board shows a in Done, so d does not jump up and back.
      s.expect(Locator.inside(column("Done"), gap("d"))).toExist();
      s.resolve(MoveOnBoard, undefined);
      s.loaded("board", [boardItem("a", 0, { status: "done" }), ...board.filter((item) => item.task.id !== "a")]);
      // a left Todo, its element with it, so no dragend comes: a is not faded in Done.
      s.expect(gap())
        .toBeAbsent()
        .expect(Locator.inside(column("Done"), Locator.text("Task a")))
        .toExist()
        .expect(faded)
        .toBeAbsent();
    }),
  ));

test("scene: the arrows step through days, the board is read and moved on the day shown, and its name goes back to today", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      s.click(HtmlLocator.role("button", { name: "Next day" }));
      expect(boardArgs(s)).toEqual({ day: TOMORROW });
      // Not today's cards under tomorrow's name while tomorrow is read.
      s.expect(Locator.text("Loading...")).toExist();

      s.loaded("board", tomorrowsBoard)
        .loaded("now", NINE + 120_000)
        .expect(dayName("Tomorrow"))
        .toExist();
      s.drop(column("Done"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: TOMORROW } }).expectExact(MoveOnBoard);
      expect(s.pending[0]?.command.args).toEqual({
        day: TOMORROW,
        commands: [
          { _tag: "Finish", taskId: "a" },
          { _tag: "Reorder", taskId: "a", day: TOMORROW, placement: { afterTaskId: null } },
        ],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined);

      s.click(dayName("Tomorrow"));
      expect(boardArgs(s)).toEqual({ day: DAY });
      s.loaded("board", board)
        .loaded("now", NINE + 121_000)
        .expect(dayName("Today"))
        .toExist();
      s.click(HtmlLocator.role("button", { name: "Previous day" }))
        .loaded("board", [])
        .loaded("now", NINE + 180_000);
      // An empty day while tasks exist elsewhere still shows its columns.
      s.loaded("hasTasks", true);
      s.expect(dayName("Yesterday")).toExist().expect(column("Todo")).toExist();
    }),
  ));

test("scene: starting work on another day's board asks first, says which day, and Cancel leaves the card", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(TOMORROW, tomorrowsBoard);
      const dialog = HtmlLocator.role("dialog", { name: "Start now" });
      // The question holds the page's shortcuts off until it is answered.
      s.drop(column("In Progress"), { data: { [TASK_TYPE]: "new" } })
        .expectNone()
        .expectMount(HoldModal());
      s.expect(
        Locator.inside(
          dialog,
          Locator.text(
            "This board is for tomorrow (future). Starting work tracks time from now and puts the task on today's board.",
          ),
        ),
      ).toExist();

      s.click(HtmlLocator.role("button", { name: "Cancel" })).expectNone();
      s.expect(dialog).toBeAbsent();

      s.loaded("now", NINE + 120_000);
      s.drop(column("In Progress"), { data: { [TASK_TYPE]: "new" } })
        .expectMount(HoldModal())
        .click(HtmlLocator.role("button", { name: "Start now" }))
        .expectExact(MoveOnBoard);
      expect(s.pending[0]?.command.args).toEqual({
        day: TOMORROW,
        commands: [
          { _tag: "Plan", taskId: "new", day: TOMORROW, placement: { afterTaskId: null } },
          { _tag: "Start", taskId: "new" },
        ],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined).expect(dialog).toBeAbsent();
    }),
  ));

const newTask = HtmlLocator.role("button", { name: "New task" });

test("scene: with no task at all, an empty board says how to make the first one, once that is known", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TodayPageNoDeps, { initialDay: DAY, today: DAY, canCreate: true });
      s.loaded("board", []).loaded("keys", new Map()).loaded("schedules", []).loaded("timeOff", []).loaded("now", NINE);
      // While it is read, the columns show: no first-run text flashes for someone with tasks.
      s.expect(column("Todo")).toExist().expect(Locator.text("New task")).toBeAbsent();

      s.loaded("hasTasks", false);
      s.expect(column("Todo"))
        .toBeAbsent()
        .expect(Locator.text("No tasks yet. Create one, start its timer, and Linday keeps track of your day."))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "New task" }))
        .toExist()
        .expect(Locator.text("Or press C for a new task and ⌘K for every command."))
        .toExist();
    }),
  ));

test("scene: the first task, made with New task, is planned for the day shown, or goes to the backlog on a day that is over", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TodayPageNoDeps, { initialDay: DAY, today: DAY, canCreate: true });
      s.loaded("board", []).loaded("keys", new Map()).loaded("schedules", []).loaded("timeOff", []).loaded("now", NINE);
      s.loaded("hasTasks", false);
      s.click(newTask);
      s.childEmit(CreateTaskDialog, CreateTaskDialogEvents.Submitted({ title: "Write report" })).expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Write report", day: DAY });
      s.resolve(CreateTask, "t1");

      // Yesterday is over: the task goes to the backlog, not onto that day.
      s.click(HtmlLocator.role("button", { name: "Previous day" }))
        .loaded("board", [])
        .loaded("hasTasks", false);
      s.click(newTask);
      s.childEmit(CreateTaskDialog, CreateTaskDialogEvents.Submitted({ title: "Write report" })).expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Write report" });
      s.resolve(CreateTask, "t2");
    }),
  ));

test("scene: with Linear connected and no task at all, the empty board says the tasks come from Linear, with no way to create one", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TodayPageNoDeps, { initialDay: DAY, today: DAY, canCreate: false });
      s.loaded("board", []).loaded("keys", new Map()).loaded("schedules", []).loaded("timeOff", []).loaded("now", NINE);
      s.loaded("hasTasks", false);
      s.expect(Locator.text("No tasks yet. The issues assigned to you in Linear appear in the backlog after the next sync."))
        .toExist()
        .expect(newTask)
        .toBeAbsent()
        .expect(Locator.text("Or press C for a new task and ⌘K for every command."))
        .toBeAbsent();
    }),
  ));
