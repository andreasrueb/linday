import type { BrowserContext, Route } from "@playwright/test";

/*
 * A fake of Everhour's REST API as far as linday uses it, behaving as the real
 * one did when checked on 2026-11-12: `POST /time` adds, `PUT /time/{id}`
 * sets, a stopped timer books its run to its start date rounded up to whole
 * minutes, and every record keeps a history with UTC times.
 */

export const EVERHOUR_KEY = "everhour_e2e_key";
const ME = 7;

interface Record_ {
  id: number;
  task: string;
  date: string;
  time: number;
  history: Array<{ id: number; action: string; time: number; createdAt: string; createdBy: number; previousTime: number }>;
}

export type EverhourWrite =
  | { readonly call: "add"; readonly task: string; readonly seconds: number }
  | { readonly call: "set"; readonly task: string; readonly seconds: number }
  | { readonly call: "start"; readonly task: string; readonly day: string }
  | { readonly call: "stop" };

/** Access-Control-Allow-Headers of api.everhour.com, as answered on 2026-11-16. */
const CORS_ALLOWED_HEADERS = new Set([
  "x-api-key",
  "x-accept-version",
  "accept",
  "content-type",
  "x-device",
  "x-session-id",
  "x-jira-addon-token",
  "authorization",
  "mcp-session-id",
  "mcp-protocol-version",
]);
/** Headers the browser sets itself; they need no permission. */
const BROWSER_HEADERS = new Set(["user-agent", "referer", "origin", "accept-language", "accept-encoding", "content-length"]);

const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

/** Time off as the team's list has it; `user` defaults to the key's own user. */
export interface FakeTimeOff {
  readonly id: number;
  readonly user?: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly kind: string;
  readonly note?: string;
  readonly period?: "full-day" | "half-of-day";
  /** By the hour instead of by the day. */
  readonly seconds?: number;
}

export function fakeEverhour(tasks: ReadonlyArray<{ id: string; name: string }>) {
  let timeOff: ReadonlyArray<FakeTimeOff> = [];
  const records: Record_[] = [];
  const writes: EverhourWrite[] = [];
  let timer: { task: string; date: string; startedMs: number } | null = null;
  let nextId = 1;
  let revoked = false;
  const nameOf = (id: string) => tasks.find((task) => task.id === id)?.name ?? id;

  const book = (task: string, date: string, seconds: number, action: string) => {
    let record = records.find((r) => r.task === task && r.date === date);
    if (record === undefined) {
      record = { id: nextId++, task, date, time: 0, history: [] };
      records.push(record);
    }
    record.history.push({
      id: nextId++,
      action,
      time: seconds,
      createdAt: stamp(Date.now()),
      createdBy: ME,
      previousTime: record.time,
    });
    record.time += seconds;
    return record;
  };
  const stop = () => {
    if (timer === null) return;
    book(timer.task, timer.date, Math.max(60, Math.ceil((Date.now() - timer.startedMs) / 60_000) * 60), "TIMER");
    timer = null;
  };
  const recordJson = (record: Record_) => ({
    id: record.id,
    time: record.time,
    date: record.date,
    user: ME,
    isLocked: false,
    task: { id: record.task, name: nameOf(record.task) },
    history: record.history,
  });
  const timerJson = () =>
    timer === null
      ? { status: "stopped" }
      : {
          status: "active",
          startedAt: stamp(timer.startedMs),
          userDate: timer.date,
          task: { id: timer.task, name: nameOf(timer.task) },
        };

  const handle = async (route: Route) => {
    const request = route.request();
    // Route interception skips the browser's CORS check, so the fake makes it:
    // a request header Everhour's preflight does not allow fails the request.
    const blocked = Object.keys(request.headers()).filter(
      (name) => !name.startsWith("sec-") && !BROWSER_HEADERS.has(name) && !CORS_ALLOWED_HEADERS.has(name),
    );
    if (blocked.length > 0) throw new Error(`Everhour's CORS answer does not allow the headers ${blocked.join(", ")}`);
    if (revoked || request.headers()["x-api-key"] !== EVERHOUR_KEY) {
      return route.fulfill({ status: 403, json: { code: 403, message: "Access denied" } });
    }
    const url = new URL(request.url());
    const method = request.method();
    const body = () => request.postDataJSON() as Record<string, any>;
    const path = url.pathname;
    if (method === "GET" && path === "/users/me") {
      return route.fulfill({ json: { id: ME, name: "Test User", team: { id: 1, name: "Acme" } } });
    }
    if (method === "GET" && path === "/tasks/search") {
      const query = url.searchParams.get("query") ?? "";
      return route.fulfill({
        json: tasks.filter((task) => task.name.includes(query)).map((task) => ({ ...task, status: "open" })),
      });
    }
    if (method === "GET" && /^\/users\/\d+\/time$/.test(path)) {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      return route.fulfill({ json: records.filter((r) => r.date >= from && r.date <= to).map(recordJson) });
    }
    // The whole team's time off that touches the range, whatever user is asked for (checked 2026-11-26).
    if (method === "GET" && path === "/resource-planner/assignments") {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      return route.fulfill({
        json: timeOff
          .filter((entry) => entry.endDate >= from && entry.startDate <= to)
          .map((entry) => ({
            id: entry.id,
            type: "time-off",
            status: "approved",
            user: { id: entry.user ?? ME, name: "Someone" },
            startDate: entry.startDate,
            endDate: entry.endDate,
            includeWeekends: false,
            timeOffType: { id: 1, name: entry.kind, paid: true },
            note: entry.note ?? "",
            ...(entry.seconds === undefined
              ? { timeOffDurationType: "days", timeOffPeriod: entry.period ?? "full-day" }
              : { timeOffDurationType: "hours", time: entry.seconds }),
          })),
      });
    }
    if (method === "POST" && path === "/time") {
      const { task, date, time } = body();
      writes.push({ call: "add", task, seconds: time });
      return route.fulfill({ status: 201, json: recordJson(book(task, date, time, "ADD")) });
    }
    const put = /^\/time\/(\d+)$/.exec(path);
    if (method === "PUT" && put) {
      const record = records.find((r) => r.id === Number(put[1]))!;
      const { time } = body();
      writes.push({ call: "set", task: record.task, seconds: time });
      return route.fulfill({ json: recordJson(book(record.task, record.date, time - record.time, "EDIT")) });
    }
    if (method === "GET" && path === "/timers/current") return route.fulfill({ json: timerJson() });
    if (method === "POST" && path === "/timers") {
      const { task, userDate } = body();
      stop();
      timer = { task, date: userDate, startedMs: Date.now() };
      writes.push({ call: "start", task, day: userDate });
      return route.fulfill({ status: 201, json: timerJson() });
    }
    if (method === "DELETE" && path === "/timers/current") {
      stop();
      writes.push({ call: "stop" });
      return route.fulfill({ json: { status: "stopped" } });
    }
    throw new Error(`The fake does not know ${method} ${path}`);
  };

  return {
    writes,
    /** The user's timesheet: seconds per task and day. */
    timesheet: () => records.map((r) => ({ task: r.task, date: r.date, seconds: r.time })),
    runningTask: () => timer?.task ?? null,
    /** What Everhour holds as the team's approved time off from now on. */
    setTimeOff: (entries: ReadonlyArray<FakeTimeOff>) => {
      timeOff = entries;
    },
    /** From now on the key is refused, as after it was revoked in Everhour. */
    revoke: () => {
      revoked = true;
    },
    install: async (target: BrowserContext): Promise<void> => {
      await target.route("https://api.everhour.com/**", handle);
    },
  };
}
