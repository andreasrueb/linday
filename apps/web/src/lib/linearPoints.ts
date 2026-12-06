import { formatHours, parseHours } from "./schedule";

/*
 * What one point of a Linear estimate is worth in a team, as Settings shows
 * it: one text field per team, empty for no rule.
 */

/** A week of hours: more for one point is a typing mistake. */
const MAX_MINUTES = 7 * 24 * 60;

/** The field's text for a team's rule: "2h", "1h 30m", "45m"; empty without one. */
export const pointText = (minutes: number | undefined): string => (minutes === undefined ? "" : formatHours(minutes));

/**
 * What a typed rule stands for: `null` minutes for an empty field (no rule),
 * minutes for "2", "1.5", "1,5h", "1h 30m", "1:30" (a bare number is hours)
 * and "45m" or "45 min". `invalid` for anything else, for nothing and for
 * more than a week.
 */
export const parsePoint = (text: string): { readonly minutes: number | null } | "invalid" => {
  const input = text.trim().toLowerCase();
  if (input === "") return { minutes: null };
  const onlyMinutes = /^(\d{1,5})\s*(?:m|min)$/.exec(input);
  const minutes = onlyMinutes === null ? parseHours(input) : Number(onlyMinutes[1]);
  return minutes === null || minutes <= 0 || minutes > MAX_MINUTES ? "invalid" : { minutes };
};

/** What the rule means for an issue, in words. */
export const pointSummary = (minutes: number | undefined): string =>
  minutes === undefined
    ? "Estimates in Linear are not used."
    : `An issue estimated at 3 points gets ${formatHours(Math.round(3 * minutes))}.`;
