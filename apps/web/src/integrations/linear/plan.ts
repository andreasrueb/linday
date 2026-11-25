import type { Command, TaskStatus } from "@linday/shared";
import * as Schema from "effect/Schema";
import type { LinearIssue, LinearStartedState } from "./LinearApi";

/*
 * What one sync does, as pure data: which tasks to create, update, finish,
 * reopen or delete, and which links to write or remove. Read-only towards Linear.
 *
 * - The hand-off state of a team is its last `started` state by position
 *   ("Testing" in ENG and WEB). From there on the developer's work is done.
 * - Only completion is synced: an issue reaching the hand-off state (or a
 *   completed, canceled or duplicate state) finishes the task; moving back
 *   before it reopens a finished task. Linear's "in progress" says nothing
 *   about the timer.
 * - Remote changes count only against the stored snapshot, so a local Finish
 *   stays while the issue has not moved in Linear.
 * - An issue that is no longer mine (someone else's, unassigned in a team not
 *   picked, archived or deleted) takes its task along if no time was tracked
 *   on it. A task with time stays, still linked, so it keeps following the
 *   issue and Everhour still finds it by its key.
 */

export const LINEAR = "linear";

export const Phase = Schema.Literals(["open", "handedOff"]);
export type Phase = typeof Phase.Type;

/** What linday last saw of an issue; stored as JSON on the link. */
export const RemoteSnapshot = Schema.Struct({
  identifier: Schema.String,
  url: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  stateName: Schema.String,
  phase: Phase,
  estimate: Schema.NullOr(Schema.Number),
  labels: Schema.Array(Schema.String),
});
export type RemoteSnapshot = typeof RemoteSnapshot.Type;

/** `detached` is no longer written: a sync links such tasks again or deletes them. */
export const LinkState = Schema.Literals(["linked", "detached"]);
export type LinkState = typeof LinkState.Type;

export interface Link {
  readonly taskId: string;
  readonly externalId: string;
  readonly state: LinkState;
  readonly remote: RemoteSnapshot;
}

/** The parts of a local task the sync compares with. */
export interface LocalTask {
  readonly title: string;
  readonly description: string | null;
  readonly status: TaskStatus;
  readonly running: boolean;
  /** Time was tracked on it, or its timer runs. */
  readonly tracked: boolean;
}

/** Write the link with what linday saw of the issue, or remove it with its task. */
export type LinkWrite = { readonly _tag: "Put"; readonly remote: RemoteSnapshot } | { readonly _tag: "Remove" };

/** Commands to run for one issue, and the link to write with them, in one transaction. */
export interface SyncStep {
  readonly issueId: string;
  readonly identifier: string;
  readonly taskId: string;
  readonly commands: ReadonlyArray<Command>;
  readonly link: LinkWrite | null;
}

export interface SyncInput {
  readonly viewerId: string;
  /** Teams whose unassigned issues are mine. */
  readonly unassignedTeamIds: ReadonlyArray<string>;
  /** Issues in scope according to Linear: mine or unassigned in picked teams, unstarted or started. */
  readonly candidates: ReadonlyArray<LinearIssue>;
  /** The issues of links with a task, as they are now; missing ones no longer exist or are out of reach. */
  readonly linkedIssues: ReadonlyArray<LinearIssue>;
  readonly startedStates: ReadonlyArray<LinearStartedState>;
  readonly links: ReadonlyArray<Link>;
  /** Local tasks by id, for every link and every candidate's task id. */
  readonly tasks: ReadonlyMap<string, LocalTask>;
}

/** The task a newly imported issue becomes; stable, so a repeated sync cannot duplicate it. */
export const taskIdOf = (issueId: string): string => `${LINEAR}:${issueId}`;

/** The last `started` state of each team. */
export const handOffStateIds = (states: ReadonlyArray<LinearStartedState>): ReadonlySet<string> => {
  const last = new Map<string, LinearStartedState>();
  for (const state of states) {
    const current = last.get(state.teamId);
    if (current === undefined || state.position > current.position) last.set(state.teamId, state);
  }
  return new Set([...last.values()].map((state) => state.id));
};

/** Mine: assigned to me, or unassigned in a picked team; never when archived. Any state. */
export const isMine = (issue: LinearIssue, viewerId: string, unassignedTeamIds: ReadonlySet<string>): boolean =>
  !issue.archived &&
  (issue.assigneeId === viewerId || (issue.assigneeId === null && unassignedTeamIds.has(issue.teamId)));

const DONE_TYPES = new Set(["completed", "canceled", "duplicate"]);

export const phaseOf = (issue: LinearIssue, handOff: ReadonlySet<string>): Phase =>
  DONE_TYPES.has(issue.state.type) || handOff.has(issue.state.id) ? "handedOff" : "open";

const titleOf = (issue: LinearIssue) => issue.title.trim() || issue.identifier;

const snapshotOf = (issue: LinearIssue, phase: Phase): RemoteSnapshot => ({
  identifier: issue.identifier,
  url: issue.url,
  title: titleOf(issue),
  description: issue.description,
  stateName: issue.state.name,
  phase,
  estimate: issue.estimate,
  labels: issue.labels,
});

const sameSnapshot = (a: RemoteSnapshot, b: RemoteSnapshot) =>
  a.identifier === b.identifier &&
  a.url === b.url &&
  a.title === b.title &&
  a.description === b.description &&
  a.stateName === b.stateName &&
  a.phase === b.phase &&
  a.estimate === b.estimate &&
  a.labels.length === b.labels.length &&
  a.labels.every((label, i) => label === b.labels[i]);

/** An `UpdateTask` bringing the task's title and description in line with the issue, if they differ. */
const contentUpdate = (taskId: string, task: LocalTask, issue: LinearIssue): Command[] => {
  const title = titleOf(issue);
  const update = {
    ...(title === task.title ? {} : { title }),
    ...(issue.description === task.description ? {} : { description: issue.description }),
  };
  return Object.keys(update).length === 0 ? [] : [{ _tag: "UpdateTask", taskId, ...update }];
};

export const planSync = (input: SyncInput): SyncStep[] => {
  const handOff = handOffStateIds(input.startedStates);
  const unassignedTeamIds = new Set(input.unassignedTeamIds);
  const linkByIssue = new Map(input.links.map((link) => [link.externalId, link]));
  const candidateIds = new Set(
    input.candidates.filter((issue) => phaseOf(issue, handOff) === "open").map((issue) => issue.id),
  );
  const issues = new Map<string, LinearIssue>();
  for (const issue of [...input.candidates, ...input.linkedIssues]) issues.set(issue.id, issue);

  const steps: SyncStep[] = [];
  for (const issue of issues.values()) {
    const link = linkByIssue.get(issue.id);
    const taskId = link?.taskId ?? taskIdOf(issue.id);
    const task = input.tasks.get(taskId);
    const phase = phaseOf(issue, handOff);
    const put = (remote: RemoteSnapshot): LinkWrite => ({ _tag: "Put", remote });
    const step = (commands: ReadonlyArray<Command>, next: SyncStep["link"]) => {
      if (commands.length > 0 || next !== null) {
        steps.push({ issueId: issue.id, identifier: issue.identifier, taskId, commands, link: next });
      }
    };

    if (link === undefined) {
      // Only issues in scope are taken in. The task may exist already, from a backup import.
      if (!candidateIds.has(issue.id)) continue;
      const commands: Command[] =
        task === undefined
          ? [{ _tag: "CreateTask", id: taskId, title: titleOf(issue), description: issue.description }]
          : contentUpdate(taskId, task, issue);
      step(commands, put(snapshotOf(issue, phase)));
      continue;
    }

    // Linked once and its task is gone: the user deleted it, so it stays deleted.
    if (task === undefined) continue;

    // No longer mine and never worked on: it leaves the backlog, and comes back if it is mine again.
    if (!task.tracked && !isMine(issue, input.viewerId, unassignedTeamIds)) {
      step([{ _tag: "DeleteTask", taskId }], { _tag: "Remove" });
      continue;
    }

    const commands = contentUpdate(taskId, task, issue);
    let seenPhase = phase;
    if (phase !== link.remote.phase) {
      if (phase === "handedOff" && task.status !== "done") {
        // A running timer is not stopped from Linear; the next sync after it stops finishes the task.
        if (task.running) seenPhase = link.remote.phase;
        else commands.push({ _tag: "Finish", taskId });
      } else if (phase === "open" && task.status === "done") {
        commands.push({ _tag: "Reopen", taskId });
      }
    }
    const remote = snapshotOf(issue, seenPhase);
    // A link detached by an earlier version is linked again.
    step(commands, link.state === "linked" && sameSnapshot(remote, link.remote) ? null : put(remote));
  }

  // Deleted in Linear, or out of reach: a task never worked on goes; one with time stays as it is.
  for (const link of input.links) {
    if (issues.has(link.externalId)) continue;
    const task = input.tasks.get(link.taskId);
    if (task === undefined || task.tracked) continue;
    steps.push({
      issueId: link.externalId,
      identifier: link.remote.identifier,
      taskId: link.taskId,
      commands: [{ _tag: "DeleteTask", taskId: link.taskId }],
      link: { _tag: "Remove" },
    });
  }
  return steps;
};
