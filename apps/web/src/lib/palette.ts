import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { PaletteTask } from "@/data/Reads";
import { formatDay } from "@/lib/format";
import { addDays } from "@/lib/time";

/*
 * What the command palette computes from its input: which tasks match and in
 * what order, and what a typed duration or day means. Pure, so it is tested
 * without the palette.
 */

/** Where a found task is right now; results are grouped in this order. */
export const TASK_SECTIONS = ["Today", "Planned", "Backlog", "Done"] as const;
export type TaskSection = (typeof TASK_SECTIONS)[number];

/** At most this many results per section, so one section never hides the next. */
const SECTION_LIMITS: Record<TaskSection, number> = { Today: 8, Planned: 6, Backlog: 8, Done: 5 };

const fold = (text: string) => text.normalize("NFC").toLowerCase();

/** The words of a query, lower-cased. */
export const tokensOf = (query: string): ReadonlyArray<string> => fold(query).split(/\s+/).filter((t) => t !== "");

/** Whether every word of `query` occurs in `text`. An empty query matches. */
export const matches = (text: string, query: string): boolean => {
  const folded = fold(text);
  return tokensOf(query).every((token) => folded.includes(token));
};

export const sectionOf = (task: PaletteTask, today: string): TaskSection =>
  task.status === "done"
    ? "Done"
    : task.plannedDay === today
      ? "Today"
      : task.plannedDay !== null
        ? "Planned"
        : "Backlog";

/** How well one word matches a task; 0 when it does not. */
const tokenScore = (token: string, title: string, key: string, labels: ReadonlyArray<string>): number => {
  if (key !== "" && key === token) return 100;
  if (key !== "" && key.includes(token)) return 60;
  if (title.startsWith(token)) return 50;
  if (title.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(token))) return 30;
  if (title.includes(token)) return 10;
  if (labels.some((label) => label.startsWith(token))) return 8;
  return 0;
};

export interface TaskMatch {
  readonly task: PaletteTask;
  readonly section: TaskSection;
  /** The Linear issue key of a linked task. */
  readonly key: string | undefined;
}

/**
 * The tasks matching every word of `query` in their title, Linear key or a
 * label, grouped by section. Within a section the best match comes first, then
 * backlog order (the latest first among done tasks).
 */
export const searchTasks = (
  tasks: ReadonlyArray<PaletteTask>,
  keys: ReadonlyMap<string, string>,
  query: string,
  today: string,
): ReadonlyArray<TaskMatch> => {
  const tokens = tokensOf(query);
  if (tokens.length === 0) return [];
  const scored: Array<TaskMatch & { readonly score: number }> = [];
  for (const task of tasks) {
    const key = keys.get(task.id);
    const title = fold(task.title);
    const labels = task.labels.map((label) => label.nameKey);
    let score = 0;
    for (const token of tokens) {
      const part = tokenScore(token, title, fold(key ?? ""), labels);
      if (part === 0) {
        score = 0;
        break;
      }
      score += part;
    }
    if (score > 0) scored.push({ task, section: sectionOf(task, today), key, score });
  }
  return TASK_SECTIONS.flatMap((section) =>
    scored
      .filter((match) => match.section === section)
      .sort(
        (a, b) =>
          b.score - a.score ||
          (section === "Done" ? (b.task.doneDay ?? "").localeCompare(a.task.doneDay ?? "") : 0) ||
          a.task.position - b.task.position ||
          a.task.id.localeCompare(b.task.id),
      )
      .slice(0, SECTION_LIMITS[section])
      .map(({ task, key }): TaskMatch => ({ task, section, key })),
  );
};

export interface TextPart {
  readonly text: string;
  readonly match: boolean;
}

/** `text` cut into parts, marking the first occurrence of each word of `query`. */
export const highlight = (text: string, query: string): ReadonlyArray<TextPart> => {
  const folded = text.toLowerCase();
  // Lower-casing changes the length of a few characters; then nothing is marked.
  if (folded.length !== text.length) return [{ text, match: false }];
  const ranges: Array<[number, number]> = [];
  for (const token of tokensOf(query)) {
    const at = folded.indexOf(token);
    if (at >= 0) ranges.push([at, at + token.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const parts: TextPart[] = [];
  let end = 0;
  for (const [from, to] of ranges) {
    if (to <= end) continue;
    const start = Math.max(from, end);
    if (start > end) parts.push({ text: text.slice(end, start), match: false });
    parts.push({ text: text.slice(start, to), match: true });
    end = to;
  }
  if (end < text.length) parts.push({ text: text.slice(end), match: false });
  return parts;
};

/** Minutes in a working day, as estimates count it ("1d"). */
const DAY_MINUTES = 480;

/**
 * A typed duration in minutes: "45m", "45 min", "90" (minutes), "1h", "1.5h",
 * "1,5h", "1h30", "1h 30m", "1:30", "1d". Null for anything else and for zero.
 */
export const parseDuration = (text: string): number | null => {
  const input = text.trim().toLowerCase();
  let minutes: number | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,3}):([0-5]\d)$/.exec(input))) minutes = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /^(\d{1,3}(?:[.,]\d+)?)\s*h(?:\s*([0-5]?\d)\s*(?:m|min)?)?$/.exec(input))) {
    minutes = Number(m[1]!.replace(",", ".")) * 60 + Number(m[2] ?? 0);
  } else if ((m = /^(\d{1,4})\s*(?:m|min)?$/.exec(input))) minutes = Number(m[1]);
  else if ((m = /^(\d{1,2})\s*d$/.exec(input))) minutes = Number(m[1]) * DAY_MINUTES;
  if (minutes === null) return null;
  const rounded = Math.round(minutes);
  return rounded > 0 ? rounded : null;
};

export interface PlanDay {
  readonly day: string;
  /** "Today", "Tomorrow" or e.g. "Thu, Nov 26". */
  readonly label: string;
}

/** Days offered without typing: today and the six after it, so every weekday once. */
const PLAN_DAYS = 7;

const weekday = (day: string) =>
  DateTime.formatUtc(DateTime.makeUnsafe(`${day}T12:00:00Z`), { locale: "en-US", weekday: "long" });

const realDay = (year: number, month: number, date: number): string | null => {
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  return Option.match(DateTime.make(`${iso}T00:00:00Z`), {
    onNone: () => null,
    onSome: (parsed) => (DateTime.formatIsoDate(parsed) === iso ? iso : null),
  });
};

/** A typed date: "12.12", "12.12.", "12.12.2026" (day first) or "2026-12-12". Without a year, the next such date. */
const typedDay = (input: string, today: string): string | null => {
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input))) return realDay(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = /^(\d{1,2})\.(\d{1,2})\.?(\d{4})?$/.exec(input))) {
    if (m[3] !== undefined) return realDay(Number(m[3]), Number(m[2]), Number(m[1]));
    const year = Number(today.slice(0, 4));
    const thisYear = realDay(year, Number(m[2]), Number(m[1]));
    return thisYear !== null && thisYear >= today ? thisYear : realDay(year + 1, Number(m[2]), Number(m[1]));
  }
  return null;
};

/**
 * The days a task can be planned for, for what was typed: the coming week
 * filtered by name ("fri", "tomorrow"), or the one date typed. Never a past day.
 */
export const planDays = (query: string, today: string): ReadonlyArray<PlanDay> => {
  const input = query.trim();
  const typed = typedDay(input, today);
  if (typed !== null) return typed >= today ? [{ day: typed, label: formatDay(typed, today) }] : [];
  return Array.from({ length: PLAN_DAYS }, (_, i) => addDays(today, i))
    .filter((day) => matches(`${formatDay(day, today)} ${weekday(day)}`, input))
    .map((day) => ({ day, label: formatDay(day, today) }));
};
