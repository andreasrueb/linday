import { type Command, type Label, runningMs } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import type { PaletteTask, PlannedDay, RunningTimer } from "@/data/Reads";
import type { BadgeStatus } from "@/lib/badge";
import { taskBadge } from "@/lib/badge";
import type { EstimateOption } from "@/lib/estimates";
import { formatDay, formatDuration, formatEstimate, formatMinutes, formatMs } from "@/lib/format";
import { matches, parseDuration, planDays, searchTasks, sectionOf, type TaskSection } from "@/lib/palette";
import type { PalettePage, PaletteState } from "@/lib/paletteState";
import type { ContinueOffer } from "./continueOffer";
import { toggled } from "@/lib/utils";

/*
 * The command palette's rows for what it shows, as data: each row says what
 * it does as an `action`, which the palette's `update` carries out.
 */

/** A key and what it does on the selected row, for the footer. */
export type Hint = readonly [key: string, label: string];

/** The lucide icons a row can show, by their `ui/icons` names. */
export type RowIconName =
  | "ArrowUpRight"
  | "BarChart3"
  | "CalendarDays"
  | "Check"
  | "Clock"
  | "Inbox"
  | "List"
  | "Pause"
  | "Play"
  | "Plus"
  | "RotateCcw"
  | "Settings"
  | "Sun"
  | "Tag"
  | "Trash2"
  | "Triangle"
  | "Undo2";

export type RowIcon =
  | { readonly _tag: "Icon"; readonly name: RowIconName }
  | { readonly _tag: "Status"; readonly status: BadgeStatus }
  /** A label's colour. */
  | { readonly _tag: "Color"; readonly color: string };

export type RowLabel =
  | { readonly _tag: "Text"; readonly text: string }
  /** A task's title, its words typed marked. */
  | { readonly _tag: "Marked"; readonly text: string }
  /** `Create task "title"`. */
  | { readonly _tag: "Create"; readonly title: string };

export type RowDetail =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Label"; readonly name: string; readonly color: string };

/** Where "Go to" rows lead. */
export type GoTo = "Today" | "Planning" | "Review" | "Backlog" | "Settings";

export type RowAction =
  /** A task's row: ↵ runs `primary`, ⌘↵ (or ↵ without one, as on a done task) opens the task. */
  | { readonly _tag: "Task"; readonly taskId: string; readonly primary: Command | null }
  /** Creates a task: ↵ in the backlog, ⌘↵ planned today, ⇧⌘↵ planned and started. */
  | { readonly _tag: "Create"; readonly title: string }
  | { readonly _tag: "Navigate"; readonly page: PalettePage }
  | { readonly _tag: "Go"; readonly to: GoTo }
  | { readonly _tag: "ToggleDrawer" }
  /** Runs `commands`; the palette closes after, unless `stay` (labels: a task often gets more than one). */
  | { readonly _tag: "Execute"; readonly commands: ReadonlyArray<Command>; readonly stay: boolean }
  | { readonly _tag: "Close" }
  /** Asks for a second Enter, then deletes. */
  | { readonly _tag: "Delete"; readonly taskId: string; readonly armed: boolean }
  /** Adds `minutes` ending now. */
  | { readonly _tag: "AddTime"; readonly taskId: string; readonly minutes: number };

export interface PaletteRow {
  readonly id: string;
  readonly section?: string | undefined;
  readonly icon: RowIcon;
  readonly label: RowLabel;
  /** A Linear issue key shown before a task's title, the words typed marked. */
  readonly prefix?: string | undefined;
  /** The task a command is about, shown after its label. */
  readonly subject?: string | undefined;
  /** Marks a row that leads to more choices. */
  readonly chevron?: boolean | undefined;
  readonly detail: ReadonlyArray<RowDetail>;
  readonly keys?: ReadonlyArray<string> | undefined;
  readonly danger?: boolean | undefined;
  readonly checked?: boolean | undefined;
  readonly hints: ReadonlyArray<Hint>;
  readonly action: RowAction;
  /** The page Tab opens, for a row with more to choose from. */
  readonly more?: PalettePage;
}

export interface PaletteInput {
  /** What the rows show of the palette's state: the selection and notice do not change them. */
  readonly state: Pick<PaletteState, "page" | "query" | "armed">;
  readonly today: string;
  readonly tasks: ReadonlyArray<PaletteTask>;
  /** Whether the tasks were read: until then a typed title would only find "Create task". */
  readonly loaded: boolean;
  readonly keys: ReadonlyMap<string, string>;
  readonly labels: ReadonlyArray<Label>;
  /** The days from today on with tasks planned for them. */
  readonly days: ReadonlyArray<PlannedDay>;
  readonly running: RunningTimer | null;
  /** The time running work is counted to; `null` until the palette has read it, which leaves the running time out. */
  readonly nowMs: number | null;
  /** The zone whose midnight a running timer stops at. */
  readonly zone: DateTime.TimeZone;
  readonly offer: ContinueOffer | null;
  readonly estimateOptions: ReadonlyArray<EstimateOption>;
  readonly workdayMinutes: number;
  /** The backlog list is shown: the drawer stays closed beside it. */
  readonly onBacklog: boolean;
  /** The task whose page is shown, if any. */
  readonly shownTaskId: string | null;
  /** Offer "New task…" and "Create task": not while Linear is connected (`createsTasks`). */
  readonly canCreate: boolean;
}

const TODAY_LIMIT = 8;

const icon = (name: RowIconName): RowIcon => ({ _tag: "Icon", name });
const text = (value: string): RowLabel => ({ _tag: "Text", text: value });
const detailText = (value: string): RowDetail => ({ _tag: "Text", text: value });

/** The task a page is about, or `undefined` on the root and create pages and once it is gone. */
export const pageTask = (input: Pick<PaletteInput, "state" | "tasks">): PaletteTask | undefined => {
  const page = input.state.page;
  return "taskId" in page ? input.tasks.find((task) => task.id === page.taskId) : undefined;
};

/** The rows the palette shows for `input`, in order. */
export const paletteRows = (input: PaletteInput): ReadonlyArray<PaletteRow> => {
  const { state, today, tasks, keys, running, nowMs, zone, offer, workdayMinutes } = input;
  const { page, query, armed } = state;

  const nameOf = (task: PaletteTask) => keys.get(task.id) ?? task.title;
  const trackedMs = (task: PaletteTask) =>
    task.trackedTotalMs + (nowMs === null ? 0 : runningMs(task.runningSinceMs, nowMs, zone));

  const taskRow = (task: PaletteTask, section: string, where: TaskSection): PaletteRow => {
    const isRunning = task.runningSinceMs !== null;
    const done = task.status === "done";
    const key = keys.get(task.id);
    const tracked = trackedMs(task);
    return {
      id: `task:${task.id}`,
      section,
      icon: { _tag: "Status", status: taskBadge(task.status, isRunning) },
      prefix: key,
      label: { _tag: "Marked", text: task.title },
      detail: [
        ...task.labels.map((label): RowDetail => ({ _tag: "Label", name: label.name, color: label.color })),
        ...(where === "Planned" && task.plannedDay !== null ? [detailText(formatDay(task.plannedDay, today))] : []),
        ...(where === "Done" && task.doneDay !== null ? [detailText(formatDay(task.doneDay, today))] : []),
        ...(tracked >= 60_000
          ? [detailText(formatMs(tracked))]
          : task.estimateMinutes !== null
            ? [detailText(formatEstimate(task.estimateMinutes, workdayMinutes))]
            : []),
      ],
      hints: done
        ? [
            ["↵", "Open"],
            ["⇥", "Actions"],
          ]
        : [
            ["↵", isRunning ? "Pause timer" : "Start timer"],
            ["⌘↵", "Open"],
            ["⇥", "Actions"],
          ],
      action: {
        _tag: "Task",
        taskId: task.id,
        primary: done ? null : isRunning ? { _tag: "Pause", taskId: task.id } : { _tag: "Start", taskId: task.id },
      },
      more: { _tag: "task", taskId: task.id },
    };
  };

  const createRow = (title: string): PaletteRow => ({
    id: "create",
    section: "Create",
    icon: icon("Plus"),
    label: { _tag: "Create", title },
    detail: [],
    hints: [
      ["↵", "Add to backlog"],
      ["⌘↵", "Plan today"],
      ["⇧⌘↵", "Plan and start"],
    ],
    action: { _tag: "Create", title },
  });

  const commandRows = (): ReadonlyArray<PaletteRow> => {
    const hints: ReadonlyArray<Hint> = [["↵", "Run"]];
    const go = (id: string, name: RowIconName, label: string, to: GoTo, keys?: ReadonlyArray<string>): PaletteRow => ({
      id,
      icon: icon(name),
      label: text(label),
      detail: [],
      keys,
      hints,
      action: { _tag: "Go", to },
    });
    const rows: Array<PaletteRow> = [];
    if (input.canCreate) {
      rows.push({
        id: "new",
        section: "Create",
        icon: icon("Plus"),
        label: text("New task…"),
        detail: [],
        keys: ["C"],
        hints: [["↵", "Choose"]],
        action: { _tag: "Navigate", page: { _tag: "create" } },
        more: { _tag: "create" },
        chevron: true,
      });
    }
    rows.push(
      go("go:today", "Sun", "Go to Today", "Today", ["⌘", "1"]),
      go("go:week", "CalendarDays", "Go to Week", "Planning", ["⌘", "2"]),
      go("go:review", "BarChart3", "Go to Review", "Review", ["⌘", "3"]),
      go("go:backlog", "List", "Go to Backlog", "Backlog"),
    );
    if (!input.onBacklog) {
      rows.push({
        id: "drawer",
        icon: icon("Inbox"),
        label: text("Toggle backlog drawer"),
        detail: [],
        keys: ["⌘", "B"],
        hints,
        action: { _tag: "ToggleDrawer" },
      });
    }
    rows.push(go("go:settings", "Settings", "Open Settings", "Settings"));
    return rows.map((row) => ({ ...row, section: row.section ?? "Go to" }));
  };

  const runningRows = (): ReadonlyArray<PaletteRow> => {
    const task = running === null ? undefined : tasks.find((t) => t.id === running.taskId);
    if (running === null || task === undefined) return [];
    const hints: ReadonlyArray<Hint> = [
      ["↵", "Run"],
      ["⇥", "Actions"],
    ];
    const more: PalettePage = { _tag: "task", taskId: task.id };
    return [
      {
        id: "pause",
        section: "Running",
        icon: icon("Pause"),
        label: text("Pause timer"),
        subject: nameOf(task),
        detail: nowMs === null ? [] : [detailText(formatMs(runningMs(running.runningSinceMs, nowMs, zone)))],
        hints,
        action: { _tag: "Execute", commands: [{ _tag: "Pause", taskId: task.id }], stay: false },
        more,
      },
      {
        id: "finish",
        section: "Running",
        icon: icon("Check"),
        label: text("Finish task"),
        subject: nameOf(task),
        detail: [],
        hints,
        action: { _tag: "Execute", commands: [{ _tag: "Finish", taskId: task.id }], stay: false },
        more,
      },
    ];
  };

  /** After a pause: the task that was stopped, to start again. */
  const continueRows = (): ReadonlyArray<PaletteRow> =>
    offer === null
      ? []
      : [
          {
            id: "continue",
            section: "Paused",
            icon: icon("Play"),
            label: text("Continue"),
            subject: offer.name,
            detail:
              nowMs === null
                ? []
                : [detailText(`paused ${formatMinutes(Math.floor(Math.max(0, nowMs - offer.pausedAtMs) / 1000))}`)],
            hints: [["↵", "Start timer"]],
            action: { _tag: "Execute", commands: [{ _tag: "Start", taskId: offer.taskId }], stay: false },
            more: { _tag: "task", taskId: offer.taskId },
          },
        ];

  const rootRows = (): ReadonlyArray<PaletteRow> => {
    const typed = query.trim();
    if (!input.loaded) return [];
    if (typed === "") {
      const shown = tasks.find((task) => task.id === input.shownTaskId);
      const todays = tasks
        .filter(
          (task) => sectionOf(task, today) === "Today" && task.runningSinceMs === null && task.id !== input.shownTaskId,
        )
        // Paused work first: it is the likeliest to be resumed.
        .toSorted((a, b) => Number(b.status === "started") - Number(a.status === "started"))
        .slice(0, TODAY_LIMIT);
      return [
        ...(shown === undefined ? [] : [taskRow(shown, "This task", sectionOf(shown, today))]),
        // The shown task's own row already pauses it.
        ...(shown !== undefined && shown.runningSinceMs !== null ? [] : runningRows()),
        ...continueRows(),
        ...todays.map((task) => taskRow(task, "Today", "Today")),
        ...commandRows(),
      ];
    }
    const found = searchTasks(tasks, keys, typed, today).map((match) => taskRow(match.task, match.section, match.section));
    const commands = [...runningRows(), ...continueRows(), ...commandRows()]
      .filter((row) => row.label._tag === "Text" && matches(row.label.text, typed))
      .map((row) => ({ ...row, section: "Commands" }));
    return [...found, ...commands, ...(input.canCreate ? [createRow(typed)] : [])];
  };

  const actionRows = (task: PaletteTask): ReadonlyArray<PaletteRow> => {
    const taskId = task.id;
    const done = task.status === "done";
    const isRunning = task.runningSinceMs !== null;
    const apply: ReadonlyArray<Hint> = [["↵", "Run"]];
    const execute = (commands: ReadonlyArray<Command>): RowAction => ({ _tag: "Execute", commands, stay: false });
    const submenu = (tag: "plan" | "estimate" | "label" | "time") => ({
      hints: [["↵", "Choose"]] as ReadonlyArray<Hint>,
      action: { _tag: "Navigate", page: { _tag: tag, taskId } } as RowAction,
      more: { _tag: tag, taskId } as PalettePage,
      chevron: true,
    });
    const rows: Array<PaletteRow & { readonly label: { readonly _tag: "Text"; readonly text: string } }> = [];
    const row = (id: string, name: RowIconName, label: string, rest: Omit<PaletteRow, "id" | "icon" | "label" | "detail"> & {
      readonly detail?: ReadonlyArray<RowDetail>;
    }) => rows.push({ id, icon: icon(name), label: { _tag: "Text", text: label }, detail: [], ...rest });
    if (done) {
      row("reopen", "RotateCcw", "Reopen", { hints: apply, action: execute([{ _tag: "Reopen", taskId }]) });
    } else {
      if (isRunning) {
        row("pause", "Pause", "Pause timer", {
          detail: [detailText(formatMs(trackedMs(task)))],
          hints: apply,
          action: execute([{ _tag: "Pause", taskId }]),
        });
      } else {
        row("start", "Play", "Start timer", {
          detail: running === null ? [] : [detailText(`pauses ${keys.get(running.taskId) ?? running.title}`)],
          hints: apply,
          action: execute([{ _tag: "Start", taskId }]),
        });
      }
      row("finish", "Check", "Mark done", { hints: apply, action: execute([{ _tag: "Finish", taskId }]) });
    }
    row("open", "ArrowUpRight", "Open task", { hints: apply, action: { _tag: "Task", taskId, primary: null } });
    if (!done) {
      row("plan", "CalendarDays", "Plan for…", {
        detail: [detailText(task.plannedDay === null ? "Backlog" : formatDay(task.plannedDay, today))],
        ...submenu("plan"),
      });
    }
    row("estimate", "Triangle", "Set estimate…", {
      detail: [
        detailText(task.estimateMinutes === null ? "None" : formatEstimate(task.estimateMinutes, workdayMinutes)),
      ],
      ...submenu("estimate"),
    });
    row("label", "Tag", "Set label…", {
      detail: [detailText(task.labels.length === 0 ? "None" : task.labels.map((label) => label.name).join(", "))],
      ...submenu("label"),
    });
    row("time", "Clock", "Add time…", submenu("time"));
    const plannedDay = task.plannedDay;
    if (!done && plannedDay !== null) {
      row("unplan", "Undo2", plannedDay === today ? "Remove from today" : "Move to backlog", {
        hints: apply,
        action: execute([{ _tag: "Unplan", taskId, day: plannedDay }]),
      });
    }
    const confirming = armed === "delete";
    row("delete", "Trash2", "Delete task", {
      danger: true,
      hints: [["↵", confirming ? "Press again to delete for good" : "Delete"]],
      action: { _tag: "Delete", taskId, armed: confirming },
    });
    return rows.filter((r) => matches(r.label.text, query));
  };

  const planRows = (task: PaletteTask): ReadonlyArray<PaletteRow> => {
    const taskId = task.id;
    const from = task.plannedDay;
    const planned = new Map(input.days.map((day) => [day.day, day.plannedTasks]));
    const rows: Array<PaletteRow> = planDays(query, today).map(({ day, label }) => {
      const count = planned.get(day) ?? 0;
      return {
        id: `day:${day}`,
        icon: icon("CalendarDays"),
        label: text(label),
        detail: [detailText(count === 0 ? "nothing planned" : `${count} planned`)],
        checked: day === from,
        hints: [["↵", "Plan"]],
        action:
          day === from
            ? { _tag: "Close" }
            : {
                _tag: "Execute",
                commands: [from === null ? { _tag: "Plan", taskId, day } : { _tag: "Reschedule", taskId, from, to: day }],
                stay: false,
              },
      };
    });
    if (from !== null && matches("Backlog no day", query)) {
      rows.push({
        id: "day:none",
        icon: icon("Inbox"),
        label: text("Backlog"),
        detail: [detailText("no day")],
        hints: [["↵", "Move"]],
        action: { _tag: "Execute", commands: [{ _tag: "Unplan", taskId, day: from }], stay: false },
      });
    }
    return rows;
  };

  const estimateRows = (task: PaletteTask): ReadonlyArray<PaletteRow> => {
    const setEstimate = (minutes: number | null): RowAction => ({
      _tag: "Execute",
      commands: [{ _tag: "UpdateTask", taskId: task.id, estimateMinutes: minutes }],
      stay: false,
    });
    const rows: Array<PaletteRow> = input.estimateOptions
      .filter((option) => matches(option.label, query))
      .map((option) => ({
        id: `estimate:${option.label}`,
        icon: icon("Triangle"),
        label: text(option.label),
        detail: [],
        checked: option.value === task.estimateMinutes,
        hints: [["↵", "Set"]],
        action: setEstimate(option.value),
      }));
    const typed = parseDuration(query, workdayMinutes);
    if (typed !== null && !input.estimateOptions.some((option) => option.value === typed)) {
      rows.push({
        id: "estimate:typed",
        icon: icon("Triangle"),
        label: text(`Set ${formatDuration(typed * 60)}`),
        detail: [],
        hints: [["↵", "Set"]],
        action: setEstimate(typed),
      });
    }
    return rows;
  };

  const labelRows = (task: PaletteTask): ReadonlyArray<PaletteRow> => {
    const assigned = task.labels.map((label) => label.id);
    return input.labels
      .filter((label) => matches(label.name, query))
      .map((label) => ({
        id: `label:${label.id}`,
        icon: { _tag: "Color", color: label.color },
        label: text(label.name),
        detail: [],
        checked: assigned.includes(label.id),
        hints: [["↵", assigned.includes(label.id) ? "Remove" : "Add"]],
        action: {
          _tag: "Execute",
          commands: [
            {
              _tag: "SetLabels",
              taskId: task.id,
              labelIds: toggled(assigned, label.id),
            },
          ],
          // Stays open: a task often gets more than one label.
          stay: true,
        },
      }));
  };

  const timeRows = (task: PaletteTask): ReadonlyArray<PaletteRow> => {
    const minutes = parseDuration(query, workdayMinutes);
    if (minutes === null) return [];
    return [
      {
        id: "time:add",
        icon: icon("Clock"),
        label: text(`Add ${formatDuration(minutes * 60)}, ending now`),
        detail: [],
        hints: [["↵", "Add"]],
        action: { _tag: "AddTime", taskId: task.id, minutes },
      },
    ];
  };

  if (page._tag === "root") return rootRows();
  if (page._tag === "create")
    return query.trim() === "" || !input.canCreate ? [] : [{ ...createRow(query.trim()), section: undefined }];
  const task = pageTask(input);
  if (task === undefined) return [];
  switch (page._tag) {
    case "task":
      return actionRows(task);
    case "plan":
      return planRows(task);
    case "estimate":
      return estimateRows(task);
    case "label":
      return labelRows(task);
    case "time":
      return timeRows(task);
  }
};
