import type { Command, TaskStatus } from "@linday/shared";
import * as Schema from "effect/Schema";
import type { LinearIssue, LinearStartedState } from "./LinearApi";

/*
 * What one sync does, as pure data: which tasks to create, update, finish,
 * reopen or detach, and which links to write. Read-only towards Linear.
 *
 * - The hand-off state of a team is its last `started` state by position
 *   ("Testing" in ENG and WEB). From there on the developer's work is done.
 * - Only completion is synced: an issue reaching the hand-off state (or a
 *   completed, canceled or duplicate state) finishes the task; moving back
 *   before it reopens a finished task. Linear's "in progress" says nothing
 *   about the timer.
 * - Remote changes count only against the stored snapshot, so a local Finish
 *   stays while the issue has not moved in Linear.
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
}

/** Commands to run for one issue, and the link to write with them, in one transaction. */
export interface SyncStep {
  readonly issueId: string;
  readonly identifier: string;
  readonly taskId: string;
  readonly commands: ReadonlyArray<Command>;
  readonly link: { readonly state: LinkState; readonly remote: RemoteSnapshot } | null;
}

export interface SyncInput {
  readonly viewerId: string;
  /** Issues in scope according to Linear: mine or unassigned in picked teams, unstarted or started. */
  readonly candidates: ReadonlyArray<LinearIssue>;
  /** The linked issues as they are now; missing ones no longer exist or are out of reach. */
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
      step(commands, { state: "linked", remote: snapshotOf(issue, phase) });
      continue;
    }

    // Linked once and its task is gone: the user deleted it, so it stays deleted.
    if (task === undefined) continue;

    if (link.state === "detached") {
      // Taken back once it is in scope again.
      if (candidateIds.has(issue.id)) {
        step(contentUpdate(taskId, task, issue), { state: "linked", remote: snapshotOf(issue, phase) });
      }
      continue;
    }

    // Someone else's now, or archived: the task stays, with its time, but is no longer Linear's.
    if (issue.archived || (issue.assigneeId !== null && issue.assigneeId !== input.viewerId)) {
      step([], { state: "detached", remote: snapshotOf(issue, link.remote.phase) });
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
    step(commands, sameSnapshot(remote, link.remote) ? null : { state: "linked", remote });
  }
  return steps;
};
