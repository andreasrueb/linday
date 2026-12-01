import type { Change } from "./changes";
import type { Origin } from "./commands";
import type { OwnedField, RejectionReason, Target } from "./rejection";

/**
 * `locked`: only the owning integration may change the target.
 * `writeThrough`: anyone may change it; the owner pushes the change out.
 */
export type OwnershipMode = "locked" | "writeThrough";

export interface Owner {
  readonly integrationId: string;
  readonly mode: OwnershipMode;
}

/**
 * The targets integrations own among those a command touches. Task status
 * `ready -> started`, the timer, planning and position are never owned; time is
 * owned per entry, never per task.
 */
export interface Ownership {
  readonly taskFields: ReadonlyMap<string, Partial<Record<OwnedField, Owner>>>;
  readonly entries: ReadonlyMap<string, Owner>;
  /**
   * The integration owning the existence of new tasks: while it is connected,
   * only integrations create tasks (its own sync, and others' booked tasks),
   * never the user. Tasks that exist stay as they are.
   */
  readonly newTasks?: string;
}

export const nothingOwned: Ownership = { taskFields: new Map(), entries: new Map() };

const taskField = (taskId: string, field: OwnedField): Target => ({ _tag: "TaskField", taskId, field });
const entry = (entryId: string): Target => ({ _tag: "Entry", entryId });

/** The ownable targets a change writes. */
export const touches = (change: Change): ReadonlyArray<Target> => {
  switch (change._tag) {
    case "UpdateTaskContent": {
      const targets: Target[] = [];
      if (change.before.title !== change.after.title) targets.push(taskField(change.taskId, "title"));
      if (change.before.description !== change.after.description) {
        targets.push(taskField(change.taskId, "description"));
      }
      if (change.before.estimateMinutes !== change.after.estimateMinutes) {
        targets.push(taskField(change.taskId, "estimate"));
      }
      return targets;
    }
    case "SetTaskLabels":
      return [taskField(change.taskId, "labels")];
    case "SetStatus":
      return (change.from === "done") !== (change.to === "done") ? [taskField(change.taskId, "completion")] : [];
    // The entries go with their task. An integration owns what it pulled as
    // its record of the time, which stays where it came from (Everhour keeps
    // time linday did not send), so owning them does not keep a task alive.
    case "DeleteTask":
      return [taskField(change.task.id, "existence")];
    case "UpdateEntry":
      return [entry(change.before.id)];
    case "DeleteEntry":
      return [entry(change.entry.id)];
    case "InsertTask":
    case "SetTaskPosition":
    case "SetTaskPresence":
    case "AppendTransition":
    case "StartTimer":
    case "StopTimer":
    case "CorrectTimerStart":
    case "InsertEntry":
    case "InsertDay":
    case "UpdateDay":
    case "DeleteDay":
    case "InsertLabel":
    case "PutWorkSchedule":
    case "DeleteWorkSchedule":
    case "PutTimeOff":
    case "DeleteTimeOff":
    case "PutBalanceStart":
    case "DeleteBalanceStart":
    case "PutBalanceCorrection":
    case "DeleteBalanceCorrection":
    case "InsertCheckedDay":
    case "DeleteCheckedDay":
      return [];
  }
};

const ownerOf = (ownership: Ownership, target: Target): Owner | undefined =>
  target._tag === "Entry"
    ? ownership.entries.get(target.entryId)
    : ownership.taskFields.get(target.taskId)?.[target.field];

/** The first owned target `origin` may not change, as a rejection reason. */
export const ownershipViolation = (
  changes: ReadonlyArray<Change>,
  ownership: Ownership,
  origin: Origin,
): RejectionReason | undefined => {
  if (ownership.newTasks !== undefined && origin._tag === "User" && changes.some((c) => c._tag === "InsertTask")) {
    return { _tag: "TasksFromIntegration", integrationId: ownership.newTasks };
  }
  for (const change of changes) {
    for (const target of touches(change)) {
      const owner = ownerOf(ownership, target);
      if (owner === undefined || owner.mode === "writeThrough") continue;
      if (origin._tag === "Integration" && origin.integrationId === owner.integrationId) continue;
      return { _tag: "OwnedByIntegration", target, integrationId: owner.integrationId };
    }
  }
  return undefined;
};
