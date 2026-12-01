import type { RejectionReason } from "@linday/shared";

type Texts = Partial<Readonly<Record<RejectionReason["_tag"], string>>>;

/** What a refused command says to the user, by its reason's tag. */
const REFUSALS: Texts = {
  TaskNotFound: "This task no longer exists.",
  TaskIsDone: "This task is done. Reopen it first.",
  NotRunning: "This task's timer is not running.",
  EntryNotFound: "This entry no longer exists.",
  LabelNotFound: "This label no longer exists.",
  LabelExists: "A label with this name exists already.",
  ClockMovedBackwards: "The clock is behind time already recorded.",
  TimeOverlap: "This overlaps time already recorded.",
  InvalidInterval: "That time is not valid.",
  CrossesMidnight: "That would reach into yesterday. Add it on the task's page.",
  OwnedByIntegration: "This is managed by an integration.",
  TasksFromIntegration: "While Linear is connected, tasks come from Linear. Create the issue there.",
  InvalidInput: "That is not valid.",
  StorageReplaced: "The data was replaced. Reload the app first.",
};

/**
 * What a refusal with the reason `reason` (its tag) says: the screen's own
 * text for it (`own`, where the screen can say more), else the common one,
 * else `fallback` for a reason without one or none at all.
 */
export const refusalText = (reason: string | null | undefined, fallback: string, own: Texts = {}): string => {
  if (reason === null || reason === undefined) return fallback;
  const tag = reason as RejectionReason["_tag"];
  return own[tag] ?? REFUSALS[tag] ?? fallback;
};

/** What a refused move on a board or a list says when its reason has no text. */
export const MOVE_REFUSED = "That move was refused.";
