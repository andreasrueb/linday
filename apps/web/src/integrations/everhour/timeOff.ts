import type { TimeOffEntry } from "@linday/shared";
import { Day } from "@linday/shared";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/*
 * Everhour's time off, as `GET /resource-planner/assignments?type=time-off`
 * answered on 2026-11-26. The answer lists the whole team, colleagues' sick
 * days included, and ignores a user filter: only the user's own rows are
 * read, and nothing of the others is kept. An entry is by the day (a full or
 * half day, on each day from `startDate` to `endDate`) or by the hour (`time`
 * seconds); it has no time of day. Only approved entries came back.
 */

/** How far back and ahead of today time off is read. */
export const TIME_OFF_DAYS_BACK = 90;
export const TIME_OFF_DAYS_AHEAD = 365;

/** Whose row it is; all that is read of a colleague's. */
const OwnerNode = Schema.Struct({ user: Schema.Struct({ id: Schema.Number }) });

const TimeOffNode = Schema.Struct({
  id: Schema.Number,
  startDate: Day,
  endDate: Day,
  timeOffDurationType: Schema.optional(Schema.NullOr(Schema.String)),
  timeOffPeriod: Schema.optional(Schema.NullOr(Schema.String)),
  time: Schema.optional(Schema.NullOr(Schema.Number)),
  includeWeekends: Schema.optional(Schema.NullOr(Schema.Boolean)),
  timeOffType: Schema.optional(Schema.NullOr(Schema.Struct({ name: Schema.String }))),
  note: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeOwner = Schema.decodeUnknownOption(OwnerNode);
const decodeNode = Schema.decodeUnknownOption(TimeOffNode);

const entryOf = (node: typeof TimeOffNode.Type): TimeOffEntry | null => {
  const byHour = node.timeOffDurationType === "hours";
  const minutes = byHour ? Math.min(1440, Math.round((node.time ?? 0) / 60)) : null;
  // Hours that round to nothing take nothing off.
  if (minutes !== null && minutes < 1) return null;
  const note = node.note?.trim() ?? "";
  return {
    sourceId: String(node.id),
    startDay: node.startDate,
    endDay: node.endDate,
    portion: byHour ? "hours" : node.timeOffPeriod === "half-of-day" ? "half" : "full",
    minutes,
    weekends: node.includeWeekends === true ? "include" : "skip",
    kind: node.timeOffType?.name ?? "Time off",
    note: note === "" ? null : note,
  };
};

/**
 * The approved time off of `userId` among the team's `rows`. A row of someone
 * else is skipped whatever it looks like. `None` when a row of the user's own
 * cannot be read: then nothing is known, which is not the same as no time off.
 */
export const ownTimeOff = (rows: ReadonlyArray<unknown>, userId: number): Option.Option<TimeOffEntry[]> => {
  const entries: TimeOffEntry[] = [];
  for (const row of rows) {
    const owner = decodeOwner(row);
    if (Option.isNone(owner) || owner.value.user.id !== userId) continue;
    const node = decodeNode(row);
    if (Option.isNone(node)) return Option.none();
    if ((node.value.status ?? "approved") !== "approved") continue;
    const entry = entryOf(node.value);
    if (entry !== null) entries.push(entry);
  }
  return Option.some(entries);
};
