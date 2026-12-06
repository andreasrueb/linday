import type { Command, TaskPresence, TaskStatus } from "@linday/shared";
import * as Schema from "effect/Schema";
import type { LinearIssue, LinearStartedState } from "./LinearApi";

/*
 * What one sync does, as pure data: which tasks to create, update, finish,
 * reopen or delete, and which links to write or remove. Read-only towards Linear.
 *
 * - The hand-off state of a team is where the developer's work is done: from
 *   it on (by position) an issue counts as finished. Automatic: the last
 *   `started` state of a team with two or more ("Testing" in ENG and WEB); a
 *   team with one ("In Progress") has none. The user may pick none or another
 *   started state per team (`HandOffChoices`); a pick whose state is gone
 *   counts as automatic.
 * - Only completion is synced: an issue reaching the hand-off state (or a
 *   completed, canceled or duplicate state) finishes the task; moving back
 *   before it reopens a finished task. Linear's "in progress" says nothing
 *   about the timer.
 * - Remote changes count only against the stored snapshot, so a local Finish
 *   stays while the issue has not moved in Linear.
 * - Linear decides what is in the list: a linked issue in scope (mine or
 *   unassigned in a picked team, unstarted or started) is listed; an open
 *   issue out of scope is booked, so it shows only on the days with time. A
 *   finished one keeps what it was.
 * - An issue that is no longer mine (someone else's, unassigned in a team not
 *   picked, archived or deleted) takes its listed task along if no time was
 *   tracked on it. A task with time stays, still linked and booked, so it
 *   keeps following the issue and Everhour still finds it by its key.
 * - An issue's estimate becomes the task's time estimate where the user says
 *   what a point is worth in a team (`PointMinutes`), on tasks in the list
 *   that are not done. It fills a task without an estimate and follows the
 *   issue from then on; an estimate the user changed or took away is theirs
 *   and stays.
 * - An issue out of scope that Everhour has time on is followed by its key
 *   (`planFollow`): its task is booked from the start.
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
  /**
   * The task's time estimate as the sync last set it from `estimate`; missing or `null` when it
   * never did, or when the user changed it since. Tells Linear's estimate from the user's own.
   */
  estimateMinutes: Schema.optionalKey(Schema.NullOr(Schema.Int)),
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
  readonly presence: TaskPresence;
  readonly estimateMinutes: number | null;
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

interface SyncInput {
  readonly viewerId: string;
  /** Teams whose unassigned issues are mine. */
  readonly unassignedTeamIds: ReadonlyArray<string>;
  /** Issues in scope according to Linear: mine or unassigned in picked teams, unstarted or started. */
  readonly candidates: ReadonlyArray<LinearIssue>;
  /** The issues of links with a task, as they are now; missing ones no longer exist or are out of reach. */
  readonly linkedIssues: ReadonlyArray<LinearIssue>;
  readonly startedStates: ReadonlyArray<LinearStartedState>;
  readonly handOff: HandOffChoices;
  readonly pointMinutes: PointMinutes;
  readonly links: ReadonlyArray<Link>;
  /** Local tasks by id, for every link and every candidate's task id. */
  readonly tasks: ReadonlyMap<string, LocalTask>;
}

/** The task a newly imported issue becomes; stable, so a repeated sync cannot duplicate it. */
export const taskIdOf = (issueId: string): string => `${LINEAR}:${issueId}`;

/** A team's hand-off: no state, or one of its `started` states. A team without a choice is automatic. */
export const HandOffChoice = Schema.Union([Schema.Literal("none"), Schema.Struct({ stateId: Schema.String })]);
export type HandOffChoice = typeof HandOffChoice.Type;

/** The hand-off chosen per team id; teams not in it are automatic. */
export const HandOffChoices = Schema.Record(Schema.String, HandOffChoice);
export type HandOffChoices = typeof HandOffChoices.Type;

/** The automatic hand-off of a team with these started states: the last one, if it has two or more. */
export const automaticHandOff = (teamStates: ReadonlyArray<LinearStartedState>): LinearStartedState | null =>
  teamStates.length < 2 ? null : teamStates.reduce((last, state) => (state.position > last.position ? state : last));

/** A team's hand-off state under `choice`; a chosen state the team no longer has counts as automatic. */
export const handOffState = (
  teamStates: ReadonlyArray<LinearStartedState>,
  choice: HandOffChoice | undefined,
): LinearStartedState | null => {
  if (choice === "none") return null;
  const chosen = choice === undefined ? undefined : teamStates.find((state) => state.id === choice.stateId);
  return chosen ?? automaticHandOff(teamStates);
};

/** The started states that count as handed off: each team's hand-off state and those after it. */
export const handOffStateIds = (states: ReadonlyArray<LinearStartedState>, choices: HandOffChoices = {}): ReadonlySet<string> => {
  const byTeam = new Map<string, LinearStartedState[]>();
  for (const state of states) byTeam.set(state.teamId, [...(byTeam.get(state.teamId) ?? []), state]);
  const ids = new Set<string>();
  for (const [teamId, teamStates] of byTeam) {
    const handOff = handOffState(teamStates, choices[teamId]);
    if (handOff === null) continue;
    for (const state of teamStates) if (state.position >= handOff.position) ids.add(state.id);
  }
  return ids;
};

/** What one point of an issue's estimate is worth in minutes, per team id; a team not in it has no rule. */
export const PointMinutes = Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0)));
export type PointMinutes = typeof PointMinutes.Type;

/** The issue's estimate in minutes under its team's rule; `null` without a rule or an estimate. */
export const estimateMinutesOf = (issue: Pick<LinearIssue, "estimate" | "teamId">, pointMinutes: PointMinutes): number | null => {
  const perPoint = pointMinutes[issue.teamId];
  if (perPoint === undefined || issue.estimate === null || issue.estimate <= 0) return null;
  return Math.max(1, Math.round(issue.estimate * perPoint));
};

/** Mine: assigned to me, or unassigned in a picked team; never when archived. Any state. */
export const isMine = (issue: LinearIssue, viewerId: string, unassignedTeamIds: ReadonlySet<string>): boolean =>
  !issue.archived && (issue.assigneeId === viewerId || (issue.assigneeId === null && unassignedTeamIds.has(issue.teamId)));

const DONE_TYPES = new Set(["completed", "canceled", "duplicate"]);

const phaseOf = (issue: LinearIssue, handOff: ReadonlySet<string>): Phase =>
  DONE_TYPES.has(issue.state.type) || handOff.has(issue.state.id) ? "handedOff" : "open";

const titleOf = (issue: LinearIssue) => issue.title.trim() || issue.identifier;

const snapshotOf = (issue: LinearIssue, phase: Phase, estimateMinutes: number | null = null): RemoteSnapshot => ({
  identifier: issue.identifier,
  url: issue.url,
  title: titleOf(issue),
  description: issue.description,
  stateName: issue.state.name,
  phase,
  estimate: issue.estimate,
  labels: issue.labels,
  ...(estimateMinutes === null ? {} : { estimateMinutes }),
});

const sameSnapshot = (a: RemoteSnapshot, b: RemoteSnapshot) =>
  a.identifier === b.identifier &&
  a.url === b.url &&
  a.title === b.title &&
  a.description === b.description &&
  a.stateName === b.stateName &&
  a.phase === b.phase &&
  a.estimate === b.estimate &&
  (a.estimateMinutes ?? null) === (b.estimateMinutes ?? null) &&
  a.labels.length === b.labels.length &&
  a.labels.every((label, i) => label === b.labels[i]);

/**
 * The task's estimate after this sync (`minutes`) and the minutes to keep on the link (`from`): what
 * the sync set last, which stays there once it set one. `wanted` is the issue's estimate in minutes,
 * `null` when there is none to apply; `before` is what the link holds.
 *
 * - The task still has what the sync set: it follows the issue.
 * - The sync never set one and the task has none: it is filled.
 * - The task already has what the issue asks for (a backup brought it back without its link): it is
 *   Linear's again, and nothing is written.
 * - Anything else is the user's and stays: an estimate they changed, and one they took away.
 */
const estimateAfter = (
  task: Pick<LocalTask, "estimateMinutes">,
  wanted: number | null,
  before: number | null,
): { readonly minutes: number | null; readonly from: number | null } => {
  if (wanted === null) return { minutes: task.estimateMinutes, from: before };
  const stillOurs = task.estimateMinutes !== null && task.estimateMinutes === before;
  const neverSet = task.estimateMinutes === null && before === null;
  if (stillOurs || neverSet || task.estimateMinutes === wanted) return { minutes: wanted, from: wanted };
  return { minutes: task.estimateMinutes, from: before };
};

/**
 * An `UpdateTask` bringing the task's title and description in line with the issue, and its estimate
 * to `estimateMinutes` when given, if they differ.
 */
const contentUpdate = (taskId: string, task: LocalTask, issue: LinearIssue, estimateMinutes?: number | null): Command[] => {
  const title = titleOf(issue);
  const update = {
    ...(title === task.title ? {} : { title }),
    ...(issue.description === task.description ? {} : { description: issue.description }),
    ...(estimateMinutes === undefined || estimateMinutes === task.estimateMinutes ? {} : { estimateMinutes }),
  };
  return Object.keys(update).length === 0 ? [] : [{ _tag: "UpdateTask", taskId, ...update }];
};

export const planSync = (input: SyncInput): SyncStep[] => {
  const handOff = handOffStateIds(input.startedStates, input.handOff);
  const unassignedTeamIds = new Set(input.unassignedTeamIds);
  const linkByIssue = new Map(input.links.map((link) => [link.externalId, link]));
  const candidateIds = new Set(input.candidates.filter((issue) => phaseOf(issue, handOff) === "open").map((issue) => issue.id));
  const inScope = new Set(input.candidates.map((issue) => issue.id));
  const issues = new Map<string, LinearIssue>();
  for (const issue of [...input.linkedIssues, ...input.candidates]) issues.set(issue.id, issue);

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
      const wanted = estimateMinutesOf(issue, input.pointMinutes);
      if (task === undefined) {
        const create: Command = {
          _tag: "CreateTask",
          id: taskId,
          title: titleOf(issue),
          description: issue.description,
          ...(wanted === null ? {} : { estimateMinutes: wanted }),
        };
        step([create], put(snapshotOf(issue, phase, wanted)));
        continue;
      }
      const estimate = estimateAfter(task, task.status === "done" ? null : wanted, null);
      step(contentUpdate(taskId, task, issue, estimate.minutes), put(snapshotOf(issue, phase, estimate.from)));
      continue;
    }

    // Linked once and its task is gone: the user deleted it, so it stays deleted.
    if (task === undefined) continue;

    // No longer mine and never worked on: it leaves the backlog, and comes back if it is mine again.
    // A booked task stays: it is there for Everhour's time, which may still be on its way.
    if (!task.tracked && task.presence === "listed" && !isMine(issue, input.viewerId, unassignedTeamIds)) {
      step([{ _tag: "DeleteTask", taskId }], { _tag: "Remove" });
      continue;
    }

    // Linear's estimate counts on a task in the list whose issue is open and that is not done after this
    // sync (one this sync reopens counts, one it finishes does not); elsewhere the estimate stays as it is.
    const reopens = phase !== link.remote.phase && task.status === "done";
    const estimate = estimateAfter(
      task,
      inScope.has(issue.id) && phase === "open" && (task.status !== "done" || reopens)
        ? estimateMinutesOf(issue, input.pointMinutes)
        : null,
      link.remote.estimateMinutes ?? null,
    );
    const commands = contentUpdate(taskId, task, issue, estimate.minutes);
    // In scope: listed. Open but out of scope (someone else's, a backlog status): booked. A finished
    // issue keeps what it was, so its days do not turn into booked time afterwards.
    const presence: TaskPresence | null = inScope.has(issue.id)
      ? "listed"
      : phase === "open" && task.status !== "done"
        ? "booked"
        : null;
    if (presence !== null && presence !== task.presence) commands.push({ _tag: "SetPresence", taskId, presence });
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
    const remote = snapshotOf(issue, seenPhase, estimate.from);
    // A link detached by an earlier version is linked again.
    step(commands, link.state === "linked" && sameSnapshot(remote, link.remote) ? null : put(remote));
  }

  // Deleted in Linear, or out of reach: a task never worked on goes; one with time stays, booked.
  for (const link of input.links) {
    if (issues.has(link.externalId)) continue;
    const task = input.tasks.get(link.taskId);
    if (task === undefined) continue;
    if (task.tracked) {
      if (task.presence === "listed" && task.status !== "done") {
        steps.push({
          issueId: link.externalId,
          identifier: link.remote.identifier,
          taskId: link.taskId,
          commands: [{ _tag: "SetPresence", taskId: link.taskId, presence: "booked" }],
          link: null,
        });
      }
      continue;
    }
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

interface FollowInput {
  /** The issues Everhour has time on, fetched by their keys. */
  readonly issues: ReadonlyArray<LinearIssue>;
  readonly startedStates: ReadonlyArray<LinearStartedState>;
  readonly handOff: HandOffChoices;
  readonly links: ReadonlyArray<Link>;
  /** Local tasks by id, for every issue's task id. */
  readonly tasks: ReadonlyMap<string, LocalTask>;
}

/**
 * Takes in issues outside the list that Everhour has time on, so that time
 * lands on a task with the issue's title and key. Each task is booked: it
 * shows only on the days with time until a sync finds the issue in scope.
 * Issues linked already are left to the sync.
 */
export const planFollow = (input: FollowInput): SyncStep[] => {
  const handOff = handOffStateIds(input.startedStates, input.handOff);
  const linked = new Set(input.links.map((link) => link.externalId));
  return input.issues.flatMap((issue): SyncStep[] => {
    if (linked.has(issue.id)) return [];
    const taskId = taskIdOf(issue.id);
    const task = input.tasks.get(taskId);
    const phase = phaseOf(issue, handOff);
    const commands: Command[] =
      task === undefined
        ? [
            { _tag: "CreateTask", id: taskId, title: titleOf(issue), description: issue.description, presence: "booked" },
            ...(phase === "handedOff" ? [{ _tag: "Finish", taskId } as const] : []),
          ]
        : contentUpdate(taskId, task, issue);
    return [
      {
        issueId: issue.id,
        identifier: issue.identifier,
        taskId,
        commands,
        link: { _tag: "Put", remote: snapshotOf(issue, phase) },
      },
    ];
  });
};
