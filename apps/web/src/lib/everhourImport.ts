import * as DateTime from "effect/DateTime";
import type { EverhourImport, ImportMatch } from "@/integrations/everhour/model";
import { formatDate, formatMinutes } from "./format";

/*
 * What the history import's dialog and list say, from the service's results.
 */

/** "September 2026" for the month a day (YYYY-MM-DD) lies in. */
export const monthLabel = (day: string): string =>
  DateTime.formatUtc(DateTime.makeUnsafe(`${day}T00:00:00Z`), { locale: "en-US", month: "long", year: "numeric" });

/** Where an Everhour task's time goes, in words. */
export const matchLabel = (match: ImportMatch, taskTitle: string | null): string => {
  switch (match) {
    case "link":
      return `To ${taskTitle ?? "its task"}`;
    case "key":
      return `To ${taskTitle ?? "its task"}, by its key`;
    case "follow":
      return "To the Linear issue of its key as a booked task, or a new booked task";
    case "new":
      return "To a new booked task";
    case "ambiguous":
      return "Skipped: several tasks book to it";
    case "unlinked":
      return "Skipped: its booked task is set to book elsewhere";
  }
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 days, 64h 30m": what an import wrote. */
export const importAmount = (row: Pick<EverhourImport, "days" | "seconds">): string =>
  `${count(row.days, "day", "days")}, ${formatMinutes(row.seconds)}`;

/** One import in the list: its days, and how far it got. */
export const importSummary = (row: EverhourImport): string => {
  const range = `${formatDate(row.fromDay)} to ${formatDate(row.toDay)}`;
  const progress = row.state === "done" ? "" : ` · ${row.monthsDone} of ${row.monthsTotal} months`;
  return `${range} · ${importAmount(row)}${progress}`;
};

/** What Undo removes, said before it does. */
export const undoWarning = (row: EverhourImport): string =>
  `Undo removes the ${count(row.entries, "entry", "entries")} (${formatMinutes(row.seconds)}) this import added on ${count(
    row.days,
    "day",
    "days",
  )}${
    row.tasksMade === 0
      ? ""
      : `, and the ${count(row.tasksMade, "booked task", "booked tasks")} it made, unless you have used ${
          row.tasksMade === 1 ? "it" : "them"
        } since`
  }. Nothing changes in Everhour.`;
