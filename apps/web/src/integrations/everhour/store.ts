import { TaskPresence, TaskStatus, WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { findAll, findOne, run } from "@/data/rows";
import type { TableName } from "@/data/schema";
import { LINEAR } from "@/integrations/linear/plan";
import { IMPORT_PREFIX } from "./importPlan";
import { AttentionRow, DifferenceRow, ElsewhereRow, EverhourImport, MatchedBy, SettingsJson, UnmatchedRow } from "./model";
import { EVERHOUR, PULLED_PREFIX } from "./plan";

/*
 * The Everhour sync's rows and the queries that read them, built once per
 * service. Writes stay with the operation that makes them.
 */

const ConnectionRow = Schema.Struct({
  settings: SettingsJson,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});

const LinkRow = Schema.Struct({
  taskId: Schema.String,
  everhourTaskId: Schema.NullOr(Schema.String),
  everhourTaskName: Schema.NullOr(Schema.String),
  matchedBy: MatchedBy,
});

export const RunRow = Schema.Struct({
  id: Schema.Int,
  taskId: Schema.String,
  startedAtMs: Schema.Int,
  phase: Schema.Literals(["wanted", "cancelled", "running", "stopping"]),
  day: Schema.NullOr(Schema.String),
  everhourTaskId: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  historyAfter: Schema.NullOr(Schema.Int),
});
export type RunRow = typeof RunRow.Type;

export const BookingRow = Schema.Struct({
  taskId: Schema.String,
  day: Schema.String,
  bookedS: Schema.Int,
  version: Schema.Int,
  pendingDeltaS: Schema.NullOr(Schema.Int),
  pendingSince: Schema.NullOr(Schema.String),
  /** The Everhour task the lost correction went to, and its record's newest history entry before. */
  pendingTaskId: Schema.NullOr(Schema.String),
  pendingAfter: Schema.NullOr(Schema.Int),
  refusals: Schema.Int,
});
export type BookingRow = typeof BookingRow.Type;

const RunningTaskRow = Schema.Struct({ id: Schema.String, runningSinceMs: Schema.Int });
const RunningLinkedRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  runningSinceMs: Schema.Int,
  matchedBy: Schema.NullOr(MatchedBy),
  everhourTaskName: Schema.NullOr(Schema.String),
});
const ToSendRow = Schema.Struct({ taskId: Schema.String, day: Schema.String, bookedS: Schema.Int, localS: Schema.Int });
const DayTotalRow = Schema.Struct({ day: Schema.String, seconds: Schema.Int });
const DayRow = Schema.Struct({ day: Schema.String });
const StatusRow = Schema.Struct({ status: TaskStatus });
const TaskDay = Schema.Struct({ taskId: Schema.String, day: Schema.String });
const Total = Schema.Struct({ total: Schema.Int });
const KeyRow = Schema.Struct({ key: Schema.NullOr(Schema.String) });
const TaskIdRow = Schema.Struct({ taskId: Schema.String });
const BookedRow = Schema.Struct({ taskId: Schema.String, day: Schema.String, bookedS: Schema.Int });
const PulledRow = Schema.Struct({ id: Schema.String, taskId: Schema.String, day: Schema.String, durationMs: Schema.Int });
const LinkedTaskRow = Schema.Struct({ taskId: Schema.String, everhourTaskId: Schema.String, presence: TaskPresence });
const Range = Schema.Struct({ from: Schema.String, to: Schema.String });

export const AccountRow = Schema.Struct({ userId: Schema.Number, userName: Schema.String, teamName: Schema.String });
const ShareRow = Schema.Struct({ everhourTaskId: Schema.String, bookedS: Schema.Int });
const PulledIdRow = Schema.Struct({ id: Schema.String });
const HeldRow = Schema.Struct({ tasks: Schema.Int, days: Schema.Int, unsent: Schema.Int, totals: Schema.Int });
const EarliestRow = Schema.Struct({ day: Schema.NullOr(Schema.String) });
const EntryRow = Schema.Struct({ id: Schema.String, taskId: Schema.String, day: Schema.String });
const MadeRow = Schema.Struct({ kind: Schema.Literals(["task", "link"]), taskId: Schema.String, everhourTaskId: Schema.String });
const TitleRow = Schema.Struct({ title: Schema.String });
const LeftRow = Schema.Struct({ entries: Schema.Int, rows: Schema.Int, running: Schema.Int });

export const CONNECTIONS: ReadonlyArray<TableName> = ["integration_connections"];
export const BOOKINGS: ReadonlyArray<TableName> = ["everhour_bookings"];
export const RUNS: ReadonlyArray<TableName> = ["everhour_timer_runs"];
export const LINKS: ReadonlyArray<TableName> = ["everhour_task_links"];
export const RECORDS: ReadonlyArray<TableName> = ["everhour_records", "everhour_days"];
export const SHARES: ReadonlyArray<TableName> = ["everhour_booking_shares"];
export const ACCOUNT: ReadonlyArray<TableName> = ["everhour_account"];
export const DAYS: ReadonlyArray<TableName> = ["everhour_days"];
export const IMPORTS: ReadonlyArray<TableName> = ["everhour_imports", "everhour_import_made"];

/**
 * Compares the day of the task's run whose Everhour timer runs again, so that
 * the part of linday's timer before Everhour's goes now, not when it stops.
 */
export const compareRunDay = (sql: SqlClient.SqlClient, taskId: string) =>
  run(sql`
    INSERT INTO everhour_bookings (task_id, day, booked_s, state, version)
    SELECT task_id, day, 0, 'dirty', 1 FROM everhour_timer_runs
    WHERE task_id = ${taskId} AND phase = 'running' AND day IS NOT NULL
    ON CONFLICT (task_id, day) DO UPDATE SET state = 'dirty', note = NULL, version = version + 1`);

export const makeStore = (sql: SqlClient.SqlClient) => ({
  loadConnection: findOne({
    Request: Schema.Void,
    Result: ConnectionRow,
    execute: () =>
      sql`SELECT settings, last_sync_at_ms, last_error FROM integration_connections WHERE integration_id = ${EVERHOUR}`,
  }),
  loadLink: findOne({
    Request: Schema.String,
    Result: LinkRow,
    execute: (taskId) => sql`
      SELECT task_id, everhour_task_id, everhour_task_name, matched_by FROM everhour_task_links WHERE task_id = ${taskId}`,
  }),
  loadLinearKey: findOne({
    Request: Schema.String,
    Result: KeyRow,
    execute: (taskId) => sql`
      SELECT json_extract(remote, '$.identifier') AS key FROM integration_task_links
      WHERE integration_id = ${LINEAR} AND task_id = ${taskId} AND state = 'linked'`,
  }),
  loadAccount: findOne({
    Request: Schema.Void,
    Result: AccountRow,
    execute: () => sql`SELECT user_id, user_name, team_name FROM everhour_account`,
  }),
  loadShares: findAll({
    Request: TaskDay,
    Result: ShareRow,
    execute: ({ taskId, day }) => sql`
      SELECT everhour_task_id, booked_s FROM everhour_booking_shares
      WHERE task_id = ${taskId} AND day = ${day} ORDER BY booked_s DESC, everhour_task_id`,
  }),
  loadBooking: findOne({
    Request: TaskDay,
    Result: BookingRow,
    execute: ({ taskId, day }) => sql`
      SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
      FROM everhour_bookings WHERE task_id = ${taskId} AND day = ${day} AND state = 'dirty'`,
  }),
  loadAllPulled: findAll({
    Request: Schema.Void,
    Result: PulledIdRow,
    execute: () => sql`
      SELECT id FROM time_entries WHERE source = 'integration' AND id LIKE ${`${PULLED_PREFIX}%`} ORDER BY id`,
  }),
  loadHeld: findOne({
    Request: Schema.Void,
    Result: HeldRow,
    // What starting clean forgets: task choices (not those of the tasks
    // made for Everhour's own tasks, which stay theirs), days with time
    // booked, days with a change not sent, and day totals.
    execute: () => sql`
      SELECT (SELECT COUNT(*) FROM everhour_task_links WHERE task_id NOT LIKE ${`${PULLED_PREFIX}%`}) AS tasks,
             (SELECT COUNT(*) FROM everhour_bookings WHERE booked_s > 0) AS days,
             (SELECT COUNT(*) FROM everhour_bookings WHERE state != 'synced') AS unsent,
             (SELECT COUNT(*) FROM everhour_days) AS totals`,
  }),
  loadRuns: findAll({
    Request: Schema.Void,
    Result: RunRow,
    execute: () => sql`
      SELECT id, task_id, started_at_ms, phase, day, everhour_task_id, started_at, history_after
      FROM everhour_timer_runs ORDER BY id`,
  }),
  loadRun: findOne({
    Request: Schema.Int,
    Result: RunRow,
    execute: (id) => sql`
      SELECT id, task_id, started_at_ms, phase, day, everhour_task_id, started_at, history_after
      FROM everhour_timer_runs WHERE id = ${id}`,
  }),
  loadDirty: findAll({
    Request: Schema.Void,
    Result: BookingRow,
    execute: () => sql`
      SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
      FROM everhour_bookings WHERE state = 'dirty' ORDER BY day, task_id`,
  }),
  loadRetries: findAll({
    // `dueBy` null: every refused day that may lift, however recently it was tried.
    Request: Schema.Struct({ dueBy: Schema.NullOr(Schema.Number) }),
    Result: BookingRow,
    execute: ({ dueBy }) => sql`
      SELECT task_id, day, booked_s, version, pending_delta_s, pending_since, pending_task_id, pending_after, refusals
      FROM everhour_bookings
      WHERE state = 'refused' AND retry_at_ms IS NOT NULL AND (${dueBy} IS NULL OR retry_at_ms <= ${dueBy})
      ORDER BY day, task_id`,
  }),
  loadRunning: findOne({
    Request: Schema.Void,
    Result: RunningTaskRow,
    execute: () => sql`SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`,
  }),
  loadRunningLinked: findOne({
    Request: Schema.Void,
    Result: RunningLinkedRow,
    execute: () => sql`
      SELECT t.id, t.title, t.running_since_ms, l.matched_by, l.everhour_task_name
      FROM tasks t LEFT JOIN everhour_task_links l ON l.task_id = t.id
      WHERE t.running_since_ms IS NOT NULL`,
  }),
  loadToSend: findAll({
    Request: Schema.Void,
    Result: ToSendRow,
    // The changed days of tasks that have an Everhour task, with linday's
    // share as `loadLocalS` counts it.
    execute: () => sql`
      SELECT b.task_id, b.day, b.booked_s,
             (SELECT COALESCE(SUM((e.duration_ms + 59999) / 60000), 0) * 60 FROM time_entries e
              WHERE e.task_id = b.task_id AND e.day = b.day AND e.source != 'integration') AS local_s
      FROM everhour_bookings b JOIN everhour_task_links l ON l.task_id = b.task_id
      WHERE b.state = 'dirty' AND l.everhour_task_id IS NOT NULL`,
  }),
  loadDayTotals: findAll({
    Request: Range,
    Result: DayTotalRow,
    execute: ({ from, to }) => sql`
      SELECT day, SUM(seconds) AS seconds FROM everhour_records
      WHERE day >= ${from} AND day <= ${to} GROUP BY day`,
  }),
  loadFlaggedDays: findAll({
    Request: Range,
    Result: DayRow,
    // Days with a refused change, or with time of a task waiting for an Everhour task (as `loadUnmatched`).
    execute: ({ from, to }) => sql`
      SELECT DISTINCT b.day FROM everhour_bookings b
      WHERE b.day >= ${from} AND b.day <= ${to}
        AND (b.state = 'refused'
             OR (b.state = 'dirty'
                 AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = b.task_id)
                 AND NOT EXISTS (SELECT 1 FROM everhour_task_links l WHERE l.task_id = b.task_id)))`,
  }),
  loadStatus: findOne({
    Request: Schema.String,
    Result: StatusRow,
    execute: (taskId) => sql`SELECT status FROM tasks WHERE id = ${taskId}`,
  }),
  loadLocalS: findOne({
    Request: TaskDay,
    Result: Total,
    // linday's share: each of its own entries rounded up to whole minutes,
    // as `localSeconds`. Time pulled from Everhour is not linday's.
    execute: ({ taskId, day }) => sql`
      SELECT COALESCE(SUM((duration_ms + 59999) / 60000), 0) * 60 AS total
      FROM time_entries WHERE task_id = ${taskId} AND day = ${day} AND source != 'integration'`,
  }),
  loadReview: findAll({
    Request: Schema.Void,
    Result: AttentionRow,
    execute: () => sql`
      SELECT b.task_id, t.title, b.day, b.booked_s, b.state, b.note, b.retry_at_ms,
             (SELECT COALESCE(SUM(e.duration_ms), 0) FROM time_entries e
              WHERE e.task_id = b.task_id AND e.day = b.day AND e.source != 'integration') AS local_ms
      FROM everhour_bookings b LEFT JOIN tasks t ON t.id = b.task_id
      WHERE b.state = 'refused'
      ORDER BY b.day DESC, t.title`,
  }),
  loadUnmatched: findAll({
    Request: Schema.Void,
    Result: UnmatchedRow,
    execute: () => sql`
      SELECT b.task_id, t.title, COUNT(*) AS days,
             (SELECT COALESCE(SUM(e.duration_ms), 0) FROM time_entries e
              WHERE e.task_id = b.task_id AND e.source != 'integration'
                AND e.day IN (SELECT day FROM everhour_bookings d WHERE d.task_id = b.task_id AND d.state = 'dirty')
             ) AS local_ms
      FROM everhour_bookings b JOIN tasks t ON t.id = b.task_id
      WHERE b.state = 'dirty'
        AND NOT EXISTS (SELECT 1 FROM everhour_task_links l WHERE l.task_id = b.task_id)
      GROUP BY b.task_id
      ORDER BY t.title`,
  }),
  // A completed write says nothing about a later edit in Everhour. Compare
  // only records actually read, since older days may have totals alone.
  // Attribute explicit shares to their original task even after a remap.
  loadDifferences: findAll({
    Request: Schema.Void,
    Result: DifferenceRow,
    execute: () => sql`
      WITH amounts AS (
        SELECT b.task_id, b.day, b.booked_s, l.everhour_task_id,
          COALESCE((SELECT SUM(s.booked_s) FROM everhour_booking_shares s
                    WHERE s.task_id=b.task_id AND s.day=b.day),0) AS allocated
        FROM everhour_bookings b LEFT JOIN everhour_task_links l ON l.task_id=b.task_id
        WHERE b.state='synced' AND b.booked_s>0 AND NOT EXISTS (
          SELECT 1 FROM everhour_timer_runs t WHERE t.task_id=b.task_id AND t.day=b.day)
      ), shares AS (
        SELECT a.day,s.everhour_task_id,s.booked_s FROM amounts a
        JOIN everhour_booking_shares s USING(task_id,day) WHERE a.allocated<=a.booked_s
        UNION ALL
        SELECT day,everhour_task_id,booked_s-allocated FROM amounts WHERE booked_s>allocated
      )
      SELECT r.day,r.everhour_task_id,r.everhour_task_name,r.seconds,SUM(s.booked_s) AS booked_s,
             d.seconds AS everhour_day_s,
             (SELECT COALESCE(SUM((e.duration_ms+59999)/60000)*60,0) FROM time_entries e WHERE e.day=r.day) AS local_day_s
      FROM shares s JOIN everhour_records r USING(day,everhour_task_id)
      JOIN everhour_days d ON d.day=r.day
      GROUP BY r.day,r.everhour_task_id HAVING SUM(s.booked_s)-r.seconds>=60
      ORDER BY r.day DESC,r.everhour_task_name`,
  }),
  loadElsewhere: findAll({
    Request: Schema.String,
    Result: ElsewhereRow,
    execute: (from) => sql`
      SELECT r.everhour_task_name, r.day, r.seconds FROM everhour_records r
      WHERE r.day >= ${from} AND r.seconds > 0
        AND NOT EXISTS (SELECT 1 FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
                        WHERE l.everhour_task_id = r.everhour_task_id)
      ORDER BY r.day DESC, r.everhour_task_name`,
  }),
  loadTasksOf: findAll({
    Request: Schema.String,
    Result: TaskIdRow,
    execute: (everhourTaskId) => sql`
      SELECT l.task_id FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
      WHERE l.everhour_task_id = ${everhourTaskId}`,
  }),
  loadTaskByKey: findAll({
    Request: Schema.String,
    Result: TaskIdRow,
    execute: (key) => sql`
      SELECT l.task_id FROM integration_task_links l JOIN tasks t ON t.id = l.task_id
      WHERE l.integration_id = ${LINEAR} AND l.state = 'linked' AND json_extract(l.remote, '$.identifier') = ${key}
        AND NOT EXISTS (SELECT 1 FROM everhour_task_links e WHERE e.task_id = l.task_id)`,
  }),
  loadLinked: findAll({
    Request: Schema.Void,
    Result: LinkedTaskRow,
    execute: () => sql`
      SELECT l.task_id, l.everhour_task_id, t.presence FROM everhour_task_links l JOIN tasks t ON t.id = l.task_id
      WHERE l.everhour_task_id IS NOT NULL`,
  }),
  loadBooked: findAll({
    Request: Range,
    Result: BookedRow,
    execute: ({ from, to }) => sql`
      SELECT task_id, day, booked_s FROM everhour_bookings WHERE day >= ${from} AND day <= ${to}`,
  }),
  loadPulled: findAll({
    Request: Range,
    Result: PulledRow,
    execute: ({ from, to }) => sql`
      SELECT id, task_id, day, duration_ms FROM time_entries
      WHERE id LIKE ${`${PULLED_PREFIX}%`} AND id NOT LIKE ${`${IMPORT_PREFIX}%`} AND day >= ${from} AND day <= ${to}`,
  }),
  loadEarliestEntryDay: findOne({
    Request: Schema.Void,
    Result: EarliestRow,
    // An import's own entries do not end the next one: running it again fills the days it has not.
    execute: () => sql`SELECT MIN(day) AS day FROM time_entries WHERE id NOT LIKE ${`${IMPORT_PREFIX}%`}`,
  }),
  loadEntryDays: findAll({
    Request: Range,
    Result: DayRow,
    execute: ({ from, to }) => sql`SELECT DISTINCT day FROM time_entries WHERE day >= ${from} AND day <= ${to}`,
  }),
  loadSchedules: findAll({
    Request: Schema.Void,
    Result: WorkSchedule,
    execute: () => sql`SELECT * FROM work_schedules`,
  }),
  loadTaskTitle: findOne({
    Request: Schema.String,
    Result: TitleRow,
    execute: (taskId) => sql`SELECT title FROM tasks WHERE id = ${taskId}`,
  }),
  loadImports: findAll({
    Request: Schema.Void,
    Result: EverhourImport,
    execute: () => sql`
      SELECT i.id, i.from_day, i.to_day, i.started_at_ms, i.finished_at_ms, i.state, i.months_total, i.months_done,
             i.days, i.entries, i.seconds,
             (SELECT COUNT(*) FROM everhour_import_made m WHERE m.import_id = i.id AND m.kind = 'task') AS tasks_made
      FROM everhour_imports i ORDER BY i.started_at_ms DESC, i.id`,
  }),
  loadImport: findOne({
    Request: Schema.String,
    Result: EverhourImport,
    execute: (id) => sql`
      SELECT i.id, i.from_day, i.to_day, i.started_at_ms, i.finished_at_ms, i.state, i.months_total, i.months_done,
             i.days, i.entries, i.seconds,
             (SELECT COUNT(*) FROM everhour_import_made m WHERE m.import_id = i.id AND m.kind = 'task') AS tasks_made
      FROM everhour_imports i WHERE i.id = ${id}`,
  }),
  loadImportEntries: findAll({
    Request: Schema.String,
    Result: EntryRow,
    // `prefix` ends with ':', and an import's id has no '%' or '_' of its own.
    execute: (prefix) => sql`SELECT id, task_id, day FROM time_entries WHERE id LIKE ${`${prefix}%`} ORDER BY id`,
  }),
  loadMade: findAll({
    Request: Schema.String,
    Result: MadeRow,
    execute: (importId) => sql`
      SELECT kind, task_id, everhour_task_id FROM everhour_import_made WHERE import_id = ${importId} ORDER BY kind, task_id`,
  }),
  loadLeft: findOne({
    Request: Schema.String,
    Result: LeftRow,
    // What a task has besides an import's time: other entries, a row that is not only for time, a running timer.
    execute: (taskId) => sql`
      SELECT (SELECT COUNT(*) FROM time_entries WHERE task_id = ${taskId}) AS entries,
             (SELECT COUNT(*) FROM task_days WHERE task_id = ${taskId} AND kind != 'worked') AS rows,
             (SELECT COUNT(*) FROM tasks WHERE id = ${taskId} AND running_since_ms IS NOT NULL) AS running`,
  }),
});
