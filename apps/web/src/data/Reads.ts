import {
  BalanceCorrection,
  BalanceStart,
  Day,
  DayKind,
  Label,
  Minutes,
  TaskDay,
  TaskPresence,
  TaskStatus,
  TimeEntry,
  OWN_TIME_OFF,
  TimeOff,
  WorkSchedule,
} from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { findAll, findOne } from "./rows";

/*
 * What the screens read. Every read is one statement, or a few in one read
 * transaction so they see one snapshot. Labels and entries come back as JSON
 * arrays from the same statement instead of one query per card. The running
 * segment is never in these totals: it lives on the task row
 * (`runningSinceMs`) and screens add it with `runningMsOn`.
 */

/** A task as lists and cards show it. */
export const TaskSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  estimateMinutes: Schema.NullOr(Minutes),
  position: Schema.Finite,
  status: TaskStatus,
  runningSinceMs: Schema.NullOr(Schema.Int),
  doneDay: Schema.NullOr(Day),
  createdAtMs: Schema.Int,
  /** Closed time tracked on the task, on all days. */
  trackedTotalMs: Schema.Int,
  labels: Schema.Array(Label),
  /** `booked`: time from an integration on work outside the list; it shows only on days with time. */
  presence: TaskPresence,
});
export type TaskSummary = typeof TaskSummary.Type;

/** A task on one day's board. Hidden (`unplanned`) rows are never returned. */
export const PlanItem = Schema.Struct({
  task: TaskSummary,
  day: Day,
  kind: DayKind,
  position: Schema.Finite,
  plannedMinutes: Schema.NullOr(Minutes),
  /** Closed time tracked on this day. */
  trackedOnDayMs: Schema.Int,
  /** The status the task had at the end of this day (see `statusOnDay`). */
  statusAsOfDay: TaskStatus,
});
export type PlanItem = typeof PlanItem.Type;

export const BoardItem = Schema.Struct({ ...PlanItem.fields, entries: Schema.Array(TimeEntry) });
export type BoardItem = typeof BoardItem.Type;

/** A task as the command palette lists it: any task, with the day it is next planned for. */
export const PaletteTask = Schema.Struct({
  ...TaskSummary.fields,
  /** The first day from today on whose board shows the task, if any. */
  plannedDay: Schema.NullOr(Day),
});
export type PaletteTask = typeof PaletteTask.Type;

/** A task with its days and entries, for its page. */
export const TaskDetail = Schema.Struct({
  task: TaskSummary,
  days: Schema.Array(TaskDay),
  entries: Schema.Array(TimeEntry),
});
export type TaskDetail = typeof TaskDetail.Type;

/** One day of the statistics: plans, worked time and completions. */
export const DayStat = Schema.Struct({
  day: Day,
  /** Tasks shown on the day's board as planned or carried. */
  plannedTasks: Schema.Int,
  /** Sum of the explicit per-day budgets; a task's total estimate is never counted per day. */
  plannedMinutes: Schema.Int,
  /** Tasks with time on the day. */
  workedTasks: Schema.Int,
  trackedMs: Schema.Int,
  /** Tasks that were finished on the day, even if reopened later. */
  completedTasks: Schema.Int,
});
export type DayStat = typeof DayStat.Type;

export const RunningTimer = Schema.Struct({
  taskId: Schema.String,
  title: Schema.String,
  runningSinceMs: Schema.Int,
});
export type RunningTimer = typeof RunningTimer.Type;

/** A day with tasks planned for it, and how many. */
export const PlannedDay = Schema.Struct({ day: Day, plannedTasks: Schema.Int });
export type PlannedDay = typeof PlannedDay.Type;

/** The task worked on last, with when that work ended. */
export const LastWorked = Schema.Struct({
  taskId: Schema.String,
  title: Schema.String,
  endedAtMs: Schema.Int,
});
export type LastWorked = typeof LastWorked.Type;

export const ChartEntry = Schema.Struct({
  ...TimeEntry.fields,
  title: Schema.String,
  estimateMinutes: Schema.NullOr(Minutes),
  /** The day the task was done, if it is done now. */
  doneDay: Schema.NullOr(Day),
  /** The time tracked on the task before the entry's day, which counts against its estimate first. */
  trackedBeforeMs: Schema.Int,
});
export type ChartEntry = typeof ChartEntry.Type;

/** A day's tracked time: linday's own, and Everhour's total when it was read for the day. */
const WorkedDay = Schema.Struct({
  day: Day,
  trackedMs: Schema.Int,
  everhourSeconds: Schema.NullOr(Schema.Int),
});
export type WorkedDay = typeof WorkedDay.Type;

/** Statistics per day, with the running timer. */
export const Stats = Schema.Struct({ days: Schema.Array(DayStat), running: Schema.NullOr(RunningTimer) });
export type Stats = typeof Stats.Type;

/** The running timer as a day's chart counts it: with its task's estimate and the time tracked on it before that day. */
export const ChartRunning = Schema.Struct({
  ...RunningTimer.fields,
  estimateMinutes: Schema.NullOr(Minutes),
  trackedBeforeMs: Schema.Int,
});
export type ChartRunning = typeof ChartRunning.Type;

/** A day's entries with their task, and the running timer, for its chart. */
export const DayChart = Schema.Struct({ entries: Schema.Array(ChartEntry), running: Schema.NullOr(ChartRunning) });
export type DayChart = typeof DayChart.Type;

/**
 * A running linday timer whose Everhour timer runs too: its start and
 * Everhour's, and on the day Everhour books the run to, what linday booked
 * for the task and linday's closed entries (each rounded up to whole minutes,
 * as booked). What of the run Everhour's total holds: `runBookedSeconds`.
 */
export const EverhourRun = Schema.Struct({
  day: Day,
  startedAtMs: Schema.Int,
  everhourStartedAt: Schema.String,
  bookedS: Schema.Int,
  closedS: Schema.Int,
});
export type EverhourRun = typeof EverhourRun.Type;

/** What the balance is computed from; the schedule and time off come from their own reads. */
export const BalanceData = Schema.Struct({
  start: Schema.NullOr(BalanceStart),
  corrections: Schema.Array(BalanceCorrection),
  checkedDays: Schema.Array(Schema.String),
  /** Every day with tracked time or an Everhour total, earliest first. */
  worked: Schema.Array(WorkedDay),
  /** Whether Everhour is connected, so its totals count. */
  everhour: Schema.Boolean,
  /** Whether Everhour supplies time off (`everhourTimeOff`), so none is entered here. */
  everhourTimeOff: Schema.Boolean,
  /** The timer runs Everhour's timer mirrors now, so today's total is not counted twice. */
  everhourRuns: Schema.Array(EverhourRun),
});
export type BalanceData = typeof BalanceData.Type;

/** The time off the user entered, latest first, and whether Everhour supplies time off too. */
export const OwnTimeOff = Schema.Struct({
  entries: Schema.Array(TimeOff),
  /** Whether Everhour supplies time off (`everhourTimeOff`), so its time off counts beside these. */
  everhourTimeOff: Schema.Boolean,
});
export type OwnTimeOff = typeof OwnTimeOff.Type;

interface DayRange {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

const SummaryRow = Schema.Struct({
  ...TaskSummary.fields,
  labels: Schema.fromJsonString(Schema.Array(Label)),
});
const PaletteRow = Schema.Struct({ ...SummaryRow.fields, plannedDay: Schema.NullOr(Day) });
const PlanRow = Schema.Struct({
  ...SummaryRow.fields,
  day: Day,
  kind: DayKind,
  dayPosition: Schema.Finite,
  plannedMinutes: Schema.NullOr(Minutes),
  trackedOnDayMs: Schema.Int,
  statusAsOfDay: TaskStatus,
});
const BoardRow = Schema.Struct({ ...PlanRow.fields, entries: Schema.fromJsonString(Schema.Array(TimeEntry)) });
const Range = Schema.Struct({ from: Day, to: Day });

const byNameKey = (a: Label, b: Label) => a.nameKey.localeCompare(b.nameKey);
const byStart = (a: TimeEntry, b: TimeEntry) => (a.startedAtMs ?? -1) - (b.startedAtMs ?? -1) || a.id.localeCompare(b.id);

const toSummary = (row: typeof SummaryRow.Type): TaskSummary => ({
  id: row.id,
  title: row.title,
  description: row.description,
  estimateMinutes: row.estimateMinutes,
  position: row.position,
  status: row.status,
  runningSinceMs: row.runningSinceMs,
  doneDay: row.doneDay,
  createdAtMs: row.createdAtMs,
  trackedTotalMs: row.trackedTotalMs,
  labels: [...row.labels].sort(byNameKey),
  presence: row.presence,
});

const toPlanItem = (row: typeof PlanRow.Type): PlanItem => ({
  task: toSummary(row),
  day: row.day,
  kind: row.kind,
  position: row.dayPosition,
  plannedMinutes: row.plannedMinutes,
  trackedOnDayMs: row.trackedOnDayMs,
  statusAsOfDay: row.statusAsOfDay,
});

export class Reads extends Context.Service<
  Reads,
  {
    /** The tasks on `day`'s board in board order, with that day's entries. */
    board(day: string): Effect.Effect<ReadonlyArray<BoardItem>>;
    /** The boards of every day in `[from, to]`, by day and board order. */
    planning(from: string, to: string): Effect.Effect<ReadonlyArray<PlanItem>>;
    /** Unfinished tasks with no visible row today or later, in backlog order. */
    backlog(today: string): Effect.Effect<ReadonlyArray<TaskSummary>>;
    /** How many tasks `backlog(today)` holds. */
    backlogCount(today: string): Effect.Effect<number>;
    /** Whether any task exists at all, listed or booked, done or not. */
    hasTasks: Effect.Effect<boolean>;
    /** Every task, done ones too, in backlog order, for the command palette. */
    palette(today: string): Effect.Effect<ReadonlyArray<PaletteTask>>;
    task(id: string): Effect.Effect<Option.Option<TaskDetail>>;
    /** Each day from `from` on with tasks planned (or carried) for it, and how many, by day. */
    plannedDays(from: string): Effect.Effect<ReadonlyArray<PlannedDay>>;
    /** Statistics per day that has plans, time or completions, with the running timer. */
    stats(range?: DayRange): Effect.Effect<Stats>;
    /** A day's entries with their task, with the running timer, for its chart. */
    dayChart(day: string): Effect.Effect<DayChart>;
    /** The entries of the latest `limit` days with time before `day`. */
    recentEntries(day: string, limit?: number): Effect.Effect<ReadonlyArray<ChartEntry>>;
    labels: Effect.Effect<ReadonlyArray<Label>>;
    /** The running timer, if any. */
    running: Effect.Effect<RunningTimer | null>;
    /** Every version of the work schedule, earliest first; empty while the default applies. */
    workSchedules: Effect.Effect<ReadonlyArray<WorkSchedule>>;
    /** Every saved time off, of any source, earliest first. */
    timeOff: Effect.Effect<ReadonlyArray<TimeOff>>;
    /** The time off the user entered, latest first, for Settings. */
    ownTimeOff: Effect.Effect<OwnTimeOff>;
    /**
     * The task of the latest tracked interval, to continue after a pause;
     * `null` when that task is done or nothing was tracked yet.
     */
    lastWorked: Effect.Effect<LastWorked | null>;
    /** The balance's start, corrections and checked days, and the time tracked on each day. */
    balance: Effect.Effect<BalanceData>;
  }
>()("linday/data/Reads") {
  static readonly layer = Layer.effect(
    Reads,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const summaryColumns = sql`
        t.id, t.title, t.description, t.estimate_minutes, t.position, t.status, t.running_since_ms, t.done_day,
        t.created_at_ms, t.presence,
        COALESCE((SELECT SUM(e.duration_ms) FROM time_entries e WHERE e.task_id = t.id), 0) AS tracked_total_ms,
        (SELECT json_group_array(json_object('id', l.id, 'name', l.name, 'nameKey', l.name_key, 'color', l.color))
           FROM task_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.task_id = t.id) AS labels`;

      const planColumns = sql`${summaryColumns},
        d.day, d.kind, d.position AS day_position, d.planned_minutes,
        COALESCE((SELECT SUM(e.duration_ms) FROM time_entries e WHERE e.task_id = t.id AND e.day = d.day), 0)
          AS tracked_on_day_ms,
        COALESCE((SELECT tt.to_status FROM task_transitions tt
                  WHERE tt.task_id = t.id AND tt.day <= d.day ORDER BY tt.seq DESC LIMIT 1), 'ready')
          AS status_as_of_day`;

      const boardRows = findAll({
        Request: Day,
        Result: BoardRow,
        execute: (day) => sql`
          SELECT ${planColumns},
            (SELECT json_group_array(json_object(
                'id', e.id, 'taskId', e.task_id, 'day', e.day, 'startedAtMs', e.started_at_ms,
                'endedAtMs', e.ended_at_ms, 'durationMs', e.duration_ms, 'source', e.source))
               FROM time_entries e WHERE e.task_id = t.id AND e.day = d.day) AS entries
          FROM task_days d JOIN tasks t ON t.id = d.task_id
          WHERE d.day = ${day} AND d.kind != 'unplanned'
          ORDER BY d.position, d.task_id`,
      });
      const planRows = findAll({
        Request: Range,
        Result: PlanRow,
        execute: ({ from, to }) => sql`
          SELECT ${planColumns}
          FROM task_days d JOIN tasks t ON t.id = d.task_id
          WHERE d.day BETWEEN ${from} AND ${to} AND d.kind != 'unplanned'
          ORDER BY d.day, d.position, d.task_id`,
      });
      /** The tasks of the backlog on `today`, for the list and its count alike. */
      const inBacklog = (today: string) => sql`
        t.status != 'done' AND t.presence = 'listed'
        AND NOT EXISTS (SELECT 1 FROM task_days d
                        WHERE d.task_id = t.id AND d.day >= ${today} AND d.kind != 'unplanned')`;
      const backlogRows = findAll({
        Request: Day,
        Result: SummaryRow,
        execute: (today) => sql`
          SELECT ${summaryColumns} FROM tasks t WHERE ${inBacklog(today)} ORDER BY t.position, t.id`,
      });
      const backlogSize = findOne({
        Request: Day,
        Result: Schema.Struct({ count: Schema.Int }),
        execute: (today) => sql`SELECT COUNT(*) AS count FROM tasks t WHERE ${inBacklog(today)}`,
      });
      const anyTask = findOne({
        Request: Schema.Void,
        Result: Schema.Struct({ any: Schema.Int }),
        execute: () => sql`SELECT EXISTS (SELECT 1 FROM tasks) AS any`,
      });
      /** How many tasks a day's rows plan for it: planned or carried, not worked on only or removed. */
      const plannedTasks = sql`SUM(kind IN ('planned', 'carried'))`;
      const plannedDayRows = findAll({
        Request: Day,
        Result: PlannedDay,
        execute: (from) => sql`
          SELECT day, ${plannedTasks} AS planned_tasks FROM task_days
          WHERE day >= ${from} GROUP BY day HAVING planned_tasks > 0 ORDER BY day`,
      });
      const paletteRows = findAll({
        Request: Day,
        Result: PaletteRow,
        execute: (today) => sql`
          SELECT ${summaryColumns},
            (SELECT MIN(d.day) FROM task_days d
             WHERE d.task_id = t.id AND d.day >= ${today} AND d.kind != 'unplanned') AS planned_day
          FROM tasks t
          ORDER BY t.position, t.id`,
      });
      const taskRow = findOne({
        Request: Schema.String,
        Result: SummaryRow,
        execute: (id) => sql`SELECT ${summaryColumns} FROM tasks t WHERE t.id = ${id}`,
      });
      const daysOfTask = findAll({
        Request: Schema.String,
        Result: TaskDay,
        execute: (id) => sql`SELECT * FROM task_days WHERE task_id = ${id} ORDER BY day`,
      });
      const entriesOfTask = findAll({
        Request: Schema.String,
        Result: TimeEntry,
        execute: (id) => sql`SELECT * FROM time_entries WHERE task_id = ${id} ORDER BY day, started_at_ms, id`,
      });
      const dayStats = findAll({
        Request: Range,
        Result: DayStat,
        execute: ({ from, to }) => sql`
          WITH
            plans AS (
              SELECT day, ${plannedTasks} AS planned_tasks,
                     COALESCE(SUM(planned_minutes), 0) AS planned_minutes
              FROM task_days WHERE day BETWEEN ${from} AND ${to} GROUP BY day),
            work AS (
              SELECT day, COUNT(DISTINCT task_id) AS worked_tasks, SUM(duration_ms) AS tracked_ms
              FROM time_entries WHERE day BETWEEN ${from} AND ${to} GROUP BY day),
            done AS (
              SELECT day, COUNT(DISTINCT task_id) AS completed_tasks
              FROM task_transitions WHERE to_status = 'done' AND day BETWEEN ${from} AND ${to} GROUP BY day),
            days AS (SELECT day FROM plans UNION SELECT day FROM work UNION SELECT day FROM done)
          SELECT days.day,
                 COALESCE(plans.planned_tasks, 0) AS planned_tasks,
                 COALESCE(plans.planned_minutes, 0) AS planned_minutes,
                 COALESCE(work.worked_tasks, 0) AS worked_tasks,
                 COALESCE(work.tracked_ms, 0) AS tracked_ms,
                 COALESCE(done.completed_tasks, 0) AS completed_tasks
          FROM days
          LEFT JOIN plans ON plans.day = days.day
          LEFT JOIN work ON work.day = days.day
          LEFT JOIN done ON done.day = days.day
          ORDER BY days.day`,
      });
      const runningTimer = findOne({
        Request: Schema.Void,
        Result: RunningTimer,
        execute: () => sql`
          SELECT id AS task_id, title, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`,
      });
      /** An entry's `trackedBeforeMs`: its task's time on the days before the entry's. */
      const trackedBefore = sql.literal(
        "(SELECT COALESCE(SUM(p.duration_ms), 0) FROM time_entries p WHERE p.task_id = e.task_id AND p.day < e.day) AS tracked_before_ms",
      );
      const chartEntries = findAll({
        Request: Day,
        Result: ChartEntry,
        execute: (day) => sql`
          SELECT e.*, t.title, t.estimate_minutes, t.done_day, ${trackedBefore} FROM time_entries e JOIN tasks t ON t.id = e.task_id
          WHERE e.day = ${day} ORDER BY e.started_at_ms, e.id`,
      });
      const chartRunning = findOne({
        Request: Day,
        Result: ChartRunning,
        execute: (day) => sql`
          SELECT t.id AS task_id, t.title, t.running_since_ms, t.estimate_minutes,
                 (SELECT COALESCE(SUM(p.duration_ms), 0) FROM time_entries p WHERE p.task_id = t.id AND p.day < ${day})
                   AS tracked_before_ms
          FROM tasks t WHERE t.running_since_ms IS NOT NULL`,
      });
      const recentChartEntries = findAll({
        Request: Schema.Struct({ day: Day, limit: Schema.Int }),
        Result: ChartEntry,
        execute: ({ day, limit }) => sql`
          SELECT e.*, t.title, t.estimate_minutes, t.done_day, ${trackedBefore} FROM time_entries e JOIN tasks t ON t.id = e.task_id
          WHERE e.day IN (SELECT DISTINCT day FROM time_entries WHERE day < ${day} ORDER BY day DESC LIMIT ${limit})
          ORDER BY e.day, e.started_at_ms, e.id`,
      });
      const allLabels = findAll({
        Request: Schema.Void,
        Result: Label,
        execute: () => sql`SELECT * FROM labels`,
      });

      const allSchedules = findAll({
        Request: Schema.Void,
        Result: WorkSchedule,
        execute: () => sql`SELECT * FROM work_schedules ORDER BY effective_from`,
      });
      const allTimeOff = findAll({
        Request: Schema.Void,
        Result: TimeOff,
        execute: () => sql`SELECT * FROM time_off ORDER BY start_day, source, source_id`,
      });
      const enteredTimeOff = findAll({
        Request: Schema.Void,
        Result: TimeOff,
        execute: () => sql`
          SELECT * FROM time_off WHERE source = ${OWN_TIME_OFF}
          ORDER BY start_day DESC, end_day DESC, source_id`,
      });
      // The latest interval of any task; a finished task is told apart afterwards,
      // so an earlier task is not offered in its place.
      const latestWork = findOne({
        Request: Schema.Void,
        Result: Schema.Struct({ ...LastWorked.fields, status: TaskStatus }),
        execute: () => sql`
          SELECT e.task_id, t.title, t.status, e.ended_at_ms
          FROM time_entries e JOIN tasks t ON t.id = e.task_id
          WHERE e.ended_at_ms IS NOT NULL
          ORDER BY e.ended_at_ms DESC, e.id LIMIT 1`,
      });

      const balanceStart = findOne({
        Request: Schema.Void,
        Result: BalanceStart,
        execute: () => sql`SELECT first_day, opening_minutes, note FROM balance_start`,
      });
      const allCorrections = findAll({
        Request: Schema.Void,
        Result: BalanceCorrection,
        execute: () => sql`SELECT * FROM balance_corrections ORDER BY day, id`,
      });
      const checkedDays = findAll({
        Request: Schema.Void,
        Result: Schema.Struct({ day: Schema.String }),
        execute: () => sql`SELECT day FROM balance_checked_days ORDER BY day`,
      });
      const workedDays = findAll({
        Request: Schema.Void,
        Result: WorkedDay,
        execute: () => sql`
          WITH
            tracked AS (SELECT day, SUM(duration_ms) AS ms FROM time_entries GROUP BY day),
            days AS (SELECT day FROM tracked UNION SELECT day FROM everhour_days)
          SELECT days.day, COALESCE(tracked.ms, 0) AS tracked_ms, everhour_days.seconds AS everhour_seconds
          FROM days
          LEFT JOIN tracked ON tracked.day = days.day
          LEFT JOIN everhour_days ON everhour_days.day = days.day
          ORDER BY days.day`,
      });
      const everhourRuns = findAll({
        Request: Schema.Void,
        Result: EverhourRun,
        // linday's share as the sync counts it: its own entries, each rounded up to whole minutes.
        execute: () => sql`
          SELECT r.day, r.started_at_ms, r.started_at AS everhour_started_at,
                 COALESCE(b.booked_s, 0) AS booked_s,
                 (SELECT COALESCE(SUM((e.duration_ms + 59999) / 60000), 0) * 60 FROM time_entries e
                  WHERE e.task_id = r.task_id AND e.day = r.day AND e.source != 'integration') AS closed_s
          FROM everhour_timer_runs r
          LEFT JOIN everhour_bookings b ON b.task_id = r.task_id AND b.day = r.day
          WHERE r.phase = 'running' AND r.day IS NOT NULL AND r.started_at IS NOT NULL
          ORDER BY r.id`,
      });
      const everhourConnection = findOne({
        Request: Schema.Void,
        Result: Schema.Struct({ timeOffUnavailable: Schema.Int }),
        execute: () => sql`
          SELECT COALESCE(json_extract(settings, '$.timeOffUnavailable'), 0) AS time_off_unavailable
          FROM integration_connections WHERE integration_id = 'everhour'`,
      });
      /**
       * Whether Everhour is connected, and whether it is the source of time
       * off: only while it lets the account read time off. Otherwise the user
       * enters it here, as without Everhour.
       */
      const everhourState = Effect.map(everhourConnection(), (row) => ({
        everhour: Option.isSome(row),
        everhourTimeOff: Option.isSome(row) && row.value.timeOffUnavailable === 0,
      }));

      /** Several statements that must see one snapshot. */
      const snapshot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      return Reads.of({
        board: Effect.fn("Reads.board")(function* (day: string) {
          return (yield* boardRows(day)).map(
            (row): BoardItem => ({ ...toPlanItem(row), entries: [...row.entries].sort(byStart) }),
          );
        }),
        planning: Effect.fn("Reads.planning")(function* (from: string, to: string) {
          return (yield* planRows({ from, to })).map(toPlanItem);
        }),
        backlog: Effect.fn("Reads.backlog")(function* (today: string) {
          return (yield* backlogRows(today)).map(toSummary);
        }),
        backlogCount: Effect.fn("Reads.backlogCount")(function* (today: string) {
          return Option.match(yield* backlogSize(today), { onNone: () => 0, onSome: (row) => row.count });
        }),
        hasTasks: Effect.map(anyTask(), (row) => Option.isSome(row) && row.value.any === 1).pipe(
          Effect.withSpan("Reads.hasTasks"),
        ),
        plannedDays: Effect.fn("Reads.plannedDays")(function* (from: string) {
          return yield* plannedDayRows(from);
        }),
        palette: Effect.fn("Reads.palette")(function* (today: string) {
          return (yield* paletteRows(today)).map((row): PaletteTask => ({ ...toSummary(row), plannedDay: row.plannedDay }));
        }),
        task: Effect.fn("Reads.task")(function* (id: string) {
          const row = yield* taskRow(id);
          if (Option.isNone(row)) return Option.none<TaskDetail>();
          return Option.some<TaskDetail>({
            task: toSummary(row.value),
            days: yield* daysOfTask(id),
            entries: yield* entriesOfTask(id),
          });
        }, snapshot),
        stats: Effect.fn("Reads.stats")(function* (range: DayRange = {}) {
          const days = yield* dayStats({ from: range.from ?? "0000-01-01", to: range.to ?? "9999-12-31" });
          return { days, running: Option.getOrNull(yield* runningTimer()) };
        }, snapshot),
        dayChart: Effect.fn("Reads.dayChart")(function* (day: string) {
          const entries = yield* chartEntries(day);
          return { entries, running: Option.getOrNull(yield* chartRunning(day)) };
        }, snapshot),
        recentEntries: Effect.fn("Reads.recentEntries")(function* (day: string, limit = 7) {
          return yield* recentChartEntries({ day, limit });
        }),
        labels: Effect.map(allLabels(), (labels) => [...labels].sort(byNameKey)),
        running: Effect.map(runningTimer(), Option.getOrNull),
        workSchedules: allSchedules(),
        timeOff: allTimeOff(),
        ownTimeOff: Effect.gen(function* () {
          return { entries: yield* enteredTimeOff(), everhourTimeOff: (yield* everhourState).everhourTimeOff };
        }).pipe(snapshot, Effect.withSpan("Reads.ownTimeOff")),
        lastWorked: Effect.map(latestWork(), (row) =>
          Option.isSome(row) && row.value.status !== "done"
            ? { taskId: row.value.taskId, title: row.value.title, endedAtMs: row.value.endedAtMs }
            : null,
        ),
        balance: Effect.gen(function* () {
          const { everhour, everhourTimeOff } = yield* everhourState;
          return {
            start: Option.getOrNull(yield* balanceStart()),
            corrections: yield* allCorrections(),
            checkedDays: (yield* checkedDays()).map((row) => row.day),
            worked: yield* workedDays(),
            everhour,
            everhourTimeOff,
            everhourRuns: yield* everhourRuns(),
          };
        }).pipe(snapshot, Effect.withSpan("Reads.balance")),
      });
    }),
  );
}
