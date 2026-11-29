import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Check,
  Clock,
  Inbox,
  List,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sun,
  Tag,
  Trash2,
  Triangle,
  Undo2,
} from "lucide-react";
import { type Command, runningMs } from "@linday/shared";
import {
  addTimeEntryFn,
  commandsFn,
  createTaskFn,
  labelsAtom,
  paletteTasksAtom,
  rejectionReason,
  runningTimerAtom,
  statsAtom,
} from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useContinueOffer } from "@/atoms/continue";
import { linearKeysAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import { backlogOpenAtom, paletteAtom, type PaletteMode } from "@/atoms/ui";
import { StatusBadge, taskBadge } from "@/components/todo/StatusBadge";
import type { PaletteTask } from "@/data/Reads";
import { useEstimateOptions, useWorkdayMinutes } from "@/atoms/schedule";
import { isEditable } from "@/lib/dom";
import { formatDay, formatDuration, formatEstimate, formatMinutes, formatMs } from "@/lib/format";
import {
  highlight,
  matches,
  parseDuration,
  planDays,
  searchTasks,
  sectionOf,
  type TaskSection,
} from "@/lib/palette";
import { cn } from "@/lib/utils";

/** What the palette shows: the search, the title of a new task, a task's actions, or one action's choices. */
type Page =
  | { readonly _tag: "root" }
  | { readonly _tag: "create" }
  | { readonly _tag: "task" | "plan" | "estimate" | "label" | "time"; readonly taskId: string };

interface Modifiers {
  readonly meta: boolean;
  readonly shift: boolean;
}

/** A key and what it does on the selected row, for the footer. */
type Hint = readonly [key: string, label: string];

interface Row {
  readonly id: string;
  readonly section?: string;
  readonly icon: ReactNode;
  readonly label: ReactNode;
  /** A Linear issue key shown before a task's title. */
  readonly prefix?: ReactNode;
  /** The task a command is about, shown after its label. */
  readonly subject?: string;
  /** Marks a row that leads to more choices. */
  readonly chevron?: boolean;
  readonly detail?: ReactNode;
  readonly keys?: ReadonlyArray<string>;
  readonly danger?: boolean;
  readonly checked?: boolean;
  readonly hints: ReadonlyArray<Hint>;
  readonly run: (modifiers: Modifiers) => void;
  /** The page Tab opens, for a row with more to choose from. */
  readonly more?: Page;
}

interface Notice {
  readonly text: string;
  readonly bad: boolean;
}

const NO_TASKS: ReadonlyArray<PaletteTask> = [];
const NO_KEYS: ReadonlyMap<string, string> = new Map();

const localZone = DateTime.zoneMakeLocal();

const TODAY_LIMIT = 8;

const REJECTIONS: Record<string, string> = {
  TaskNotFound: "This task no longer exists.",
  TaskIsDone: "This task is done. Reopen it first.",
  ClockMovedBackwards: "The clock is behind time already recorded.",
  TimeOverlap: "This overlaps time already recorded.",
  InvalidInterval: "That time is not valid.",
  CrossesMidnight: "That would reach into yesterday. Add it on the task's page.",
  OwnedByIntegration: "This is managed by an integration.",
  InvalidInput: "That is not valid.",
};

const PLACEHOLDERS: Record<Page["_tag"], string> = {
  root: "Search tasks or run a command…",
  create: "Task title…",
  task: "Filter actions…",
  plan: "Day, e.g. fri or 12.12",
  estimate: "Estimate, e.g. 45m",
  label: "Filter labels…",
  time: "Duration, e.g. 45m or 1h30",
};

const EMPTY: Record<Page["_tag"], string> = {
  root: "No tasks yet. Type a title to create one.",
  create: "Type a title, then press ↵.",
  task: "No such action.",
  plan: "No such day. Try fri, tomorrow or 12.12.",
  estimate: "Type a duration, e.g. 45m, 1h30 or 1d.",
  label: "No labels. Create one on the task's page.",
  time: "Type how long you worked, e.g. 45m or 1h30. It ends now.",
};

const CHIPS: Partial<Record<Page["_tag"], string>> = {
  plan: "Plan for",
  estimate: "Estimate",
  label: "Label",
  time: "Add time",
};

const icon = "size-[15px]";

/**
 * The command palette. ⌘K opens it on the search, C on the title of a new
 * task; the top bar opens it too. Mounted once, in the app layout.
 */
export function CommandPalette() {
  const [mode, setMode] = useAtom(paletteAtom);
  // Read while closed too, so the tasks are there the moment it opens: keys typed
  // right after ⌘K must act on the task they name.
  useAtomValue(paletteTasksAtom(useToday()));

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        setMode((current) => (current === "closed" ? "search" : "closed"));
        return;
      }
      // A bare C, unless it is being typed somewhere or a dialog or menu is open.
      if (key !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditable(event.target) || document.querySelector('[role="dialog"], [role="menu"]') !== null) return;
      event.preventDefault();
      setMode("create");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setMode]);

  return (
    <DialogPrimitive.Root open={mode !== "closed"} onOpenChange={(open) => !open && setMode("closed")}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/20" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Escape goes back one level first; the body decides.
          onEscapeKeyDown={(event) => event.preventDefault()}
          className="fixed left-1/2 top-[14vh] z-50 w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-black/10 bg-popover text-[13px] shadow-[0_16px_48px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.06)] outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          {mode !== "closed" && <PaletteBody opened={mode} close={() => setMode("closed")} />}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid h-[18px] min-w-[18px] place-items-center rounded border bg-muted px-1 font-sans text-[11px] text-muted-foreground">
      {children}
    </kbd>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) =>
        part.match ? (
          <span key={i} className="font-semibold">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function PaletteBody({ opened, close }: { opened: Exclude<PaletteMode, "closed">; close: () => void }) {
  const today = useToday();
  const navigate = useNavigate();
  const pathname = useLocation().pathname;
  const tasksResult = useAtomValue(paletteTasksAtom(today));
  const tasks = AsyncResult.getOrElse(tasksResult, () => NO_TASKS);
  // Until the tasks are read, a typed title would only find "Create task": Enter must not create a duplicate.
  const loaded = !AsyncResult.isInitial(tasksResult);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const allLabels = AsyncResult.getOrElse(useAtomValue(labelsAtom), () => []);
  const stats = AsyncResult.getOrElse(useAtomValue(statsAtom), () => ({ days: [], running: null }));
  const running = AsyncResult.getOrElse(useAtomValue(runningTimerAtom), () => null);
  const now = useNow(running !== null);
  const offer = useContinueOffer();
  const estimateOptions = useEstimateOptions();
  const workdayMinutes = useWorkdayMinutes();
  const setBacklogOpen = useAtomSet(backlogOpenAtom);
  const runCommands = useAtomSet(commandsFn, { mode: "promise" });
  const createTask = useAtomSet(createTaskFn, { mode: "promise" });
  const addEntry = useAtomSet(addTimeEntryFn, { mode: "promise" });

  const [page, setPage] = useState<Page>({ _tag: opened === "create" ? "create" : "root" });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The row waiting for a second Enter before it deletes. */
  const [armed, setArmed] = useState<string | null>(null);

  const goTo = (next: Page) => {
    setPage(next);
    setQuery("");
    setSelected(0);
    setNotice(null);
    setArmed(null);
  };
  const back = () => {
    if (page._tag === "root" || (page._tag === "create" && opened === "create")) close();
    else if (page._tag === "task" || page._tag === "create") goTo({ _tag: "root" });
    else goTo({ _tag: "task", taskId: page.taskId });
  };

  /** Runs a write; a refusal stays in the palette with its reason. */
  const attempt = (write: () => Promise<unknown>, then: () => void = close) => {
    write().then(
      () => {
        setNotice(null);
        then();
      },
      (error: unknown) => {
        const reason = rejectionReason(error);
        setNotice({ text: (reason !== undefined && REJECTIONS[reason]) || "That did not work.", bad: true });
      },
    );
  };
  const execute = (commands: ReadonlyArray<Command>, then?: () => void) => attempt(() => runCommands(commands), then);
  const open = (taskId: string) => {
    navigate({ to: "/todo/$id", params: { id: taskId } });
    close();
  };
  const go = (to: "/today" | "/planning" | "/cycles" | "/backlog" | "/settings") => {
    navigate({ to });
    close();
  };

  const nameOf = (task: PaletteTask) => keys.get(task.id) ?? task.title;
  const trackedMs = (task: PaletteTask) =>
    task.trackedTotalMs + runningMs(task.runningSinceMs, now, localZone);

  const taskRow = (task: PaletteTask, section: string, where: TaskSection): Row => {
    const isRunning = task.runningSinceMs !== null;
    const done = task.status === "done";
    const primary: Command = isRunning ? { _tag: "Pause", taskId: task.id } : { _tag: "Start", taskId: task.id };
    const key = keys.get(task.id);
    const tracked = trackedMs(task);
    return {
      id: `task:${task.id}`,
      section,
      icon: <StatusBadge status={taskBadge(task.status, isRunning)} />,
      prefix: key === undefined ? undefined : <Marked text={key} query={query} />,
      label: <Marked text={task.title} query={query} />,
      detail: (
        <>
          {task.labels.map((label) => (
            <span key={label.id} className="inline-flex items-center gap-1">
              <span className="size-[7px] rounded-full" style={{ backgroundColor: label.color }} />
              {label.name}
            </span>
          ))}
          {where === "Planned" && task.plannedDay !== null && <span>{formatDay(task.plannedDay, today)}</span>}
          {where === "Done" && task.doneDay !== null && <span>{formatDay(task.doneDay, today)}</span>}
          {tracked >= 60_000 ? (
            <span>{formatMs(tracked)}</span>
          ) : (
            task.estimateMinutes !== null && <span>{formatEstimate(task.estimateMinutes, workdayMinutes)}</span>
          )}
        </>
      ),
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
      run: ({ meta }) => (meta || done ? open(task.id) : execute([primary])),
      more: { _tag: "task", taskId: task.id },
    };
  };

  const createRow = (title: string): Row => ({
    id: "create",
    section: "Create",
    icon: <Plus className={icon} />,
    label: (
      <>
        Create task <span className="font-semibold">&ldquo;{title}&rdquo;</span>
      </>
    ),
    hints: [
      ["↵", "Add to backlog"],
      ["⌘↵", "Plan today"],
      ["⇧⌘↵", "Plan and start"],
    ],
    run: ({ meta, shift }) => {
      const start = meta && shift;
      attempt(
        () => createTask({ title, ...(meta ? { day: today } : {}), ...(start ? { start: true } : {}) }),
        // Stays open for the next one, unless work on it has just begun.
        start
          ? close
          : () => {
              setQuery("");
              setSelected(0);
              setNotice({ text: `${meta ? "Planned for today" : "Added to the backlog"}: ${title}`, bad: false });
            },
      );
    },
  });

  const commandRows = (): Row[] => {
    const hints: ReadonlyArray<Hint> = [["↵", "Run"]];
    const rows: Row[] = [
      {
        id: "new",
        section: "Create",
        icon: <Plus className={icon} />,
        label: "New task…",
        keys: ["C"],
        hints: [["↵", "Choose"]],
        run: () => goTo({ _tag: "create" }),
        more: { _tag: "create" },
        chevron: true,
      },
      { id: "go:today", icon: <Sun className={icon} />, label: "Go to Today", keys: ["⌘", "1"], hints, run: () => go("/today") },
      { id: "go:week", icon: <CalendarDays className={icon} />, label: "Go to Week", keys: ["⌘", "2"], hints, run: () => go("/planning") },
      { id: "go:review", icon: <BarChart3 className={icon} />, label: "Go to Review", keys: ["⌘", "3"], hints, run: () => go("/cycles") },
      { id: "go:backlog", icon: <List className={icon} />, label: "Go to Backlog", hints, run: () => go("/backlog") },
    ];
    if (pathname !== "/backlog") {
      rows.push({
        id: "drawer",
        icon: <Inbox className={icon} />,
        label: "Toggle backlog drawer",
        keys: ["⌘", "B"],
        hints,
        run: () => {
          setBacklogOpen((isOpen) => !isOpen);
          close();
        },
      });
    }
    rows.push({ id: "go:settings", icon: <Settings className={icon} />, label: "Open Settings", hints, run: () => go("/settings") });
    return rows.map((row) => ({ section: "Go to", ...row }));
  };

  const runningRows = (): Row[] => {
    const task = running === null ? undefined : tasks.find((t) => t.id === running.taskId);
    if (running === null || task === undefined) return [];
    const hints: ReadonlyArray<Hint> = [
      ["↵", "Run"],
      ["⇥", "Actions"],
    ];
    const more: Page = { _tag: "task", taskId: task.id };
    return [
      {
        id: "pause",
        section: "Running",
        icon: <Pause className={icon} />,
        label: "Pause timer",
        subject: nameOf(task),
        detail: <span>{formatMs(runningMs(running.runningSinceMs, now, localZone))}</span>,
        hints,
        run: () => execute([{ _tag: "Pause", taskId: task.id }]),
        more,
      },
      {
        id: "finish",
        section: "Running",
        icon: <Check className={icon} />,
        label: "Finish task",
        subject: nameOf(task),
        hints,
        run: () => execute([{ _tag: "Finish", taskId: task.id }]),
        more,
      },
    ];
  };

  /** After a pause: the task that was stopped, to start again. */
  const continueRows = (): Row[] =>
    offer === null
      ? []
      : [
          {
            id: "continue",
            section: "Paused",
            icon: <Play className={icon} />,
            label: "Continue",
            subject: offer.name,
            detail: <span>paused {formatMinutes(Math.floor(Math.max(0, offer.nowMs - offer.pausedAtMs) / 1000))}</span>,
            hints: [["↵", "Start timer"]],
            run: () => execute([{ _tag: "Start", taskId: offer.taskId }]),
            more: { _tag: "task", taskId: offer.taskId },
          },
        ];

  const rootRows = (): Row[] => {
    const text = query.trim();
    if (!loaded) return [];
    if (text === "") {
      const shownId = pathname.startsWith("/todo/") ? pathname.slice("/todo/".length) : null;
      const shown = tasks.find((task) => task.id === shownId);
      const todays = tasks
        .filter((task) => sectionOf(task, today) === "Today" && task.runningSinceMs === null && task.id !== shownId)
        // Paused work first: it is the likeliest to be resumed.
        .sort((a, b) => Number(b.status === "started") - Number(a.status === "started"))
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
    const found = searchTasks(tasks, keys, text, today).map((match) => taskRow(match.task, match.section, match.section));
    const commands = [...runningRows(), ...continueRows(), ...commandRows()]
      .filter((row) => typeof row.label === "string" && matches(row.label, text))
      .map((row) => ({ ...row, section: "Commands" }));
    return [...found, ...commands, createRow(text)];
  };

  const actionRows = (task: PaletteTask): Row[] => {
    const taskId = task.id;
    const done = task.status === "done";
    const isRunning = task.runningSinceMs !== null;
    const apply: ReadonlyArray<Hint> = [["↵", "Run"]];
    const choose: ReadonlyArray<Hint> = [["↵", "Choose"]];
    const submenu = (tag: "plan" | "estimate" | "label" | "time"): Pick<Row, "hints" | "run" | "more" | "chevron"> => ({
      hints: choose,
      run: () => goTo({ _tag: tag, taskId }),
      more: { _tag: tag, taskId },
      chevron: true,
    });
    const rows: Array<Row & { readonly label: string }> = [];
    if (done) {
      rows.push({ id: "reopen", icon: <RotateCcw className={icon} />, label: "Reopen", hints: apply, run: () => execute([{ _tag: "Reopen", taskId }]) });
    } else {
      rows.push(
        isRunning
          ? { id: "pause", icon: <Pause className={icon} />, label: "Pause timer", detail: <span>{formatMs(trackedMs(task))}</span>, hints: apply, run: () => execute([{ _tag: "Pause", taskId }]) }
          : {
              id: "start",
              icon: <Play className={icon} />,
              label: "Start timer",
              detail: running === null ? undefined : <span>pauses {keys.get(running.taskId) ?? running.title}</span>,
              hints: apply,
              run: () => execute([{ _tag: "Start", taskId }]),
            },
        { id: "finish", icon: <Check className={icon} />, label: "Mark done", hints: apply, run: () => execute([{ _tag: "Finish", taskId }]) },
      );
    }
    rows.push({ id: "open", icon: <ArrowUpRight className={icon} />, label: "Open task", hints: apply, run: () => open(taskId) });
    if (!done) {
      rows.push({
        id: "plan",
        icon: <CalendarDays className={icon} />,
        label: "Plan for…",
        detail: <span>{task.plannedDay === null ? "Backlog" : formatDay(task.plannedDay, today)}</span>,
        ...submenu("plan"),
      });
    }
    rows.push(
      {
        id: "estimate",
        icon: <Triangle className={icon} />,
        label: "Set estimate…",
        detail: <span>{task.estimateMinutes === null ? "None" : formatEstimate(task.estimateMinutes, workdayMinutes)}</span>,
        ...submenu("estimate"),
      },
      {
        id: "label",
        icon: <Tag className={icon} />,
        label: "Set label…",
        detail: <span>{task.labels.length === 0 ? "None" : task.labels.map((label) => label.name).join(", ")}</span>,
        ...submenu("label"),
      },
      { id: "time", icon: <Clock className={icon} />, label: "Add time…", ...submenu("time") },
    );
    const plannedDay = task.plannedDay;
    if (!done && plannedDay !== null) {
      rows.push({
        id: "unplan",
        icon: <Undo2 className={icon} />,
        label: plannedDay === today ? "Remove from today" : "Move to backlog",
        hints: apply,
        run: () => execute([{ _tag: "Unplan", taskId, day: plannedDay }]),
      });
    }
    const confirming = armed === "delete";
    rows.push({
      id: "delete",
      icon: <Trash2 className={icon} />,
      label: "Delete task",
      danger: true,
      hints: [["↵", confirming ? "Press again to delete for good" : "Delete"]],
      run: () => {
        if (!confirming) return setArmed("delete");
        execute([{ _tag: "DeleteTask", taskId }], () => {
          if (pathname === `/todo/${taskId}`) navigate({ to: "/today" });
          close();
        });
      },
    });
    return rows.filter((row) => matches(row.label, query));
  };

  const planRows = (task: PaletteTask): Row[] => {
    const taskId = task.id;
    const from = task.plannedDay;
    const planned = new Map(stats.days.map((day) => [day.day, day.plannedTasks]));
    const rows: Row[] = planDays(query, today).map(({ day, label }) => {
      const count = planned.get(day) ?? 0;
      return {
        id: `day:${day}`,
        icon: <CalendarDays className={icon} />,
        label,
        detail: <span>{count === 0 ? "nothing planned" : `${count} planned`}</span>,
        checked: day === from,
        hints: [["↵", "Plan"]],
        run: () =>
          day === from
            ? close()
            : execute([from === null ? { _tag: "Plan", taskId, day } : { _tag: "Reschedule", taskId, from, to: day }]),
      };
    });
    if (from !== null && matches("Backlog no day", query)) {
      rows.push({
        id: "day:none",
        icon: <Inbox className={icon} />,
        label: "Backlog",
        detail: <span>no day</span>,
        hints: [["↵", "Move"]],
        run: () => execute([{ _tag: "Unplan", taskId, day: from }]),
      });
    }
    return rows;
  };

  const estimateRows = (task: PaletteTask): Row[] => {
    const setEstimate = (minutes: number | null) => () =>
      execute([{ _tag: "UpdateTask", taskId: task.id, estimateMinutes: minutes }]);
    const rows: Row[] = estimateOptions.filter((option) => matches(option.label, query)).map((option) => ({
      id: `estimate:${option.label}`,
      icon: <Triangle className={icon} />,
      label: option.label,
      checked: option.value === task.estimateMinutes,
      hints: [["↵", "Set"]],
      run: setEstimate(option.value),
    }));
    const typed = parseDuration(query, workdayMinutes);
    if (typed !== null && !estimateOptions.some((option) => option.value === typed)) {
      rows.push({
        id: "estimate:typed",
        icon: <Triangle className={icon} />,
        label: `Set ${formatDuration(typed * 60)}`,
        hints: [["↵", "Set"]],
        run: setEstimate(typed),
      });
    }
    return rows;
  };

  const labelRows = (task: PaletteTask): Row[] => {
    const assigned = task.labels.map((label) => label.id);
    return allLabels
      .filter((label) => matches(label.name, query))
      .map((label) => ({
        id: `label:${label.id}`,
        icon: <span className="size-[9px] rounded-full" style={{ backgroundColor: label.color }} />,
        label: label.name,
        checked: assigned.includes(label.id),
        hints: [["↵", assigned.includes(label.id) ? "Remove" : "Add"]],
        run: () =>
          execute(
            [
              {
                _tag: "SetLabels",
                taskId: task.id,
                labelIds: assigned.includes(label.id) ? assigned.filter((id) => id !== label.id) : [...assigned, label.id],
              },
            ],
            // Stays open: a task often gets more than one label.
            () => undefined,
          ),
      }));
  };

  const timeRows = (task: PaletteTask): Row[] => {
    const minutes = parseDuration(query, workdayMinutes);
    if (minutes === null) return [];
    return [
      {
        id: "time:add",
        icon: <Clock className={icon} />,
        label: `Add ${formatDuration(minutes * 60)}, ending now`,
        hints: [["↵", "Add"]],
        run: () => {
          // Whole minutes, as a typed start and end would give.
          const endedAtMs = Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 60_000) * 60_000;
          attempt(() =>
            addEntry({
              taskId: task.id,
              time: { _tag: "Interval", startedAtMs: endedAtMs - minutes * 60_000, endedAtMs },
            }),
          );
        },
      },
    ];
  };

  const task = "taskId" in page ? tasks.find((t) => t.id === page.taskId) : undefined;
  const rows: Row[] =
    page._tag === "root"
      ? rootRows()
      : page._tag === "create"
        ? query.trim() === ""
          ? []
          : [{ ...createRow(query.trim()), section: undefined }]
        : task === undefined
          ? []
          : page._tag === "task"
            ? actionRows(task)
            : page._tag === "plan"
              ? planRows(task)
              : page._tag === "estimate"
                ? estimateRows(task)
                : page._tag === "label"
                  ? labelRows(task)
                  : timeRows(task);

  const index = Math.min(selected, rows.length - 1);
  const current = rows[index];
  const currentId = current?.id;

  useEffect(() => {
    if (currentId !== undefined) document.getElementById(`palette-row-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [currentId, index]);

  const move = (to: number) => {
    setSelected(to);
    setArmed(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const modifiers = { meta: event.metaKey || event.ctrlKey, shift: event.shiftKey };
    if (event.key === "ArrowDown") move(rows.length === 0 ? 0 : (index + 1) % rows.length);
    else if (event.key === "ArrowUp") move(rows.length === 0 ? 0 : (index - 1 + rows.length) % rows.length);
    else if (event.key === "Enter") current?.run(modifiers);
    else if (event.key === "Tab") {
      if (!event.shiftKey && current?.more !== undefined) goTo(current.more);
    } else if (event.key === "Escape") back();
    else if (event.key === "Backspace" && query === "" && page._tag !== "root") back();
    else return;
    event.preventDefault();
  };

  const chips = [
    ...(task === undefined ? [] : [nameOf(task)]),
    ...(page._tag === "create" ? ["New task"] : []),
    ...(CHIPS[page._tag] === undefined ? [] : [CHIPS[page._tag]!]),
  ];
  const closesOnEscape = page._tag === "root" || (page._tag === "create" && opened === "create");
  const hints: ReadonlyArray<Hint> = [...(current?.hints ?? []), ["esc", closesOnEscape ? "Close" : "Back"]];

  return (
    <div onKeyDown={onKeyDown}>
      <div className="flex h-[46px] items-center gap-2 border-b px-3.5">
        <Search className="size-[15px] shrink-0 text-muted-foreground" />
        {chips.map((chip) => (
          <span
            key={chip}
            className="max-w-56 shrink-0 truncate rounded-[5px] bg-primary/10 px-1.5 py-0.5 text-[12px] font-medium text-primary"
          >
            {chip}
          </span>
        ))}
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
            setNotice(null);
            setArmed(null);
          }}
          role="combobox"
          aria-label={PLACEHOLDERS[page._tag]}
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={current === undefined ? undefined : `palette-row-${index}`}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={PLACEHOLDERS[page._tag]}
          className="min-w-0 flex-1 border-none bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/60"
        />
      </div>

      <div id="palette-list" role="listbox" aria-label="Results" className="max-h-[338px] overflow-y-auto px-1.5 pb-1.5 pt-1">
        {rows.length === 0 && (
          <p className="px-2 py-5 text-center text-muted-foreground">
            {!loaded && page._tag !== "create"
              ? "Loading…"
              : "taskId" in page && task === undefined
                ? "This task no longer exists."
                : EMPTY[page._tag]}
          </p>
        )}
        {rows.map((row, i) => (
          <div key={row.id} role="presentation">
            {row.section !== undefined && row.section !== rows[i - 1]?.section && (
              <div role="presentation" className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
                {row.section}
              </div>
            )}
            <div
              id={`palette-row-${i}`}
              role="option"
              aria-selected={i === index}
              onMouseMove={() => i !== index && move(i)}
              onClick={(event) => row.run({ meta: event.metaKey || event.ctrlKey, shift: event.shiftKey })}
              className={cn(
                "flex h-[34px] cursor-default items-center gap-2.5 rounded-[7px] px-2",
                i === index && "bg-accent",
                row.danger && "text-destructive",
              )}
            >
              <span className={cn("grid size-4 shrink-0 place-items-center", !row.danger && "text-muted-foreground")}>
                {row.icon}
              </span>
              {row.prefix !== undefined && (
                <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{row.prefix}</span>
              )}
              <span className="min-w-0 truncate">{row.label}</span>
              {row.subject !== undefined && (
                <span className="min-w-0 max-w-56 truncate text-[12px] text-muted-foreground">{row.subject}</span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-2 text-[12px] tabular-nums text-muted-foreground">
                {row.detail}
                {row.checked && <Check className="size-3.5 text-foreground" aria-label="current" />}
                {row.keys?.map((key) => <Kbd key={key}>{key}</Kbd>)}
                {row.chevron && <span aria-hidden>›</span>}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="flex h-[34px] items-center gap-3.5 border-t bg-muted/40 px-3 text-[11.5px] text-muted-foreground">
        {hints.map(([key, label]) => (
          <span key={key} className="inline-flex shrink-0 items-center gap-1.5">
            <Kbd>{key}</Kbd>
            {label}
          </span>
        ))}
        <span
          role="status"
          className={cn("ml-auto min-w-0 truncate", notice?.bad ? "text-destructive" : "text-foreground")}
        >
          {notice?.text}
        </span>
      </div>
    </div>
  );
}
