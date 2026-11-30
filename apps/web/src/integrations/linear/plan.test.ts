import { describe, expect, test } from "bun:test";
import type { TaskStatus } from "@linday/shared";
import type { LinearIssue, LinearStartedState } from "./LinearApi";
import { handOffStateIds, isMine, type Link, type LocalTask, type Phase, planSync, type RemoteSnapshot, taskIdOf } from "./plan";

const ME = "user-me";

// The ENG and WEB workflow: Testing is the last started state, so the hand-off.
const S = {
  backlog: { id: "eng-backlog", name: "Backlog", type: "backlog" },
  ready: { id: "eng-ready", name: "Ready", type: "unstarted" },
  dev: { id: "eng-dev", name: "In Progress", type: "started" },
  review: { id: "eng-review", name: "Code Review", type: "started" },
  testing: { id: "eng-testing", name: "Testing", type: "started" },
  live: { id: "eng-done", name: "Done", type: "completed" },
  discarded: { id: "eng-canceled", name: "Canceled", type: "canceled" },
  duplicate: { id: "eng-duplicate", name: "Duplicate", type: "duplicate" },
} as const;

const startedStates: LinearStartedState[] = [
  { id: S.testing.id, teamId: "eng", position: 3 },
  { id: S.dev.id, teamId: "eng", position: 1 },
  { id: S.review.id, teamId: "eng", position: 2 },
];

const issue = (n: number, overrides: Partial<LinearIssue> = {}): LinearIssue => ({
  id: `issue-${n}`,
  identifier: `ENG-${n}`,
  url: `https://linear.app/acme/issue/ENG-${n}`,
  title: `Issue ${n}`,
  description: null,
  state: S.dev,
  teamId: "eng",
  assigneeId: ME,
  archived: false,
  estimate: null,
  labels: [],
  ...overrides,
});

const snapshot = (n: number, phase: Phase, overrides: Partial<RemoteSnapshot> = {}): RemoteSnapshot => ({
  identifier: `ENG-${n}`,
  url: `https://linear.app/acme/issue/ENG-${n}`,
  title: `Issue ${n}`,
  description: null,
  stateName: phase === "open" ? S.dev.name : S.testing.name,
  phase,
  estimate: null,
  labels: [],
  ...overrides,
});

const link = (n: number, phase: Phase, state: Link["state"] = "linked"): Link => ({
  taskId: taskIdOf(`issue-${n}`),
  externalId: `issue-${n}`,
  state,
  remote: snapshot(n, phase),
});

const local = (n: number, status: TaskStatus, overrides: Partial<LocalTask> = {}): [string, LocalTask] => [
  taskIdOf(`issue-${n}`),
  { title: `Issue ${n}`, description: null, status, running: false, tracked: status !== "ready", presence: "listed", ...overrides },
];

/** What the candidates query returns of `issues`: mine or unassigned in a picked team, unstarted or started. */
const inScope = (issues: ReadonlyArray<LinearIssue>, unassignedTeamIds: ReadonlyArray<string>) =>
  issues.filter(
    (i) =>
      isMine(i, ME, new Set(unassignedTeamIds)) && (i.state.type === "unstarted" || i.state.type === "started"),
  );

const plan = (input: {
  candidates?: LinearIssue[];
  linkedIssues?: LinearIssue[];
  links?: Link[];
  tasks?: Array<[string, LocalTask]>;
  unassignedTeamIds?: string[];
}) =>
  planSync({
    viewerId: ME,
    unassignedTeamIds: input.unassignedTeamIds ?? [],
    // Linear answers the candidates query with every issue in scope, linked or not.
    candidates: input.candidates ?? inScope(input.linkedIssues ?? [], input.unassignedTeamIds ?? []),
    linkedIssues: input.linkedIssues ?? [],
    startedStates,
    links: input.links ?? [],
    tasks: new Map(input.tasks ?? []),
  });

test("the hand-off state is each team's last started state by position", () => {
  const states: LinearStartedState[] = [
    { id: "eng-dev", teamId: "eng", position: 10 },
    { id: "web-testing", teamId: "web", position: 4 },
    { id: "eng-testing", teamId: "eng", position: 30 },
    { id: "web-dev", teamId: "web", position: 2 },
    { id: "eng-review", teamId: "eng", position: 20 },
  ];
  expect([...handOffStateIds(states)].sort()).toEqual(["web-testing", "eng-testing"]);
});

test("issues in scope become tasks; issues waiting in the hand-off state do not", () => {
  const steps = plan({
    candidates: [
      issue(1, { state: S.ready, description: "Export invoices as CSV" }),
      issue(2, { state: S.review }),
      issue(3, { state: S.testing }),
    ],
  });
  expect(steps).toEqual([
    {
      issueId: "issue-1",
      identifier: "ENG-1",
      taskId: "linear:issue-1",
      commands: [
        { _tag: "CreateTask", id: "linear:issue-1", title: "Issue 1", description: "Export invoices as CSV" },
      ],
      link: {
        _tag: "Put",
        remote: snapshot(1, "open", { stateName: S.ready.name, description: "Export invoices as CSV" }),
      },
    },
    {
      issueId: "issue-2",
      identifier: "ENG-2",
      taskId: "linear:issue-2",
      commands: [{ _tag: "CreateTask", id: "linear:issue-2", title: "Issue 2", description: null }],
      link: { _tag: "Put", remote: snapshot(2, "open", { stateName: S.review.name }) },
    },
  ]);
});

describe("only a move in Linear finishes or reopens a task", () => {
  const cases: Array<{
    name: string;
    seen: Phase;
    now: LinearIssue["state"];
    status: TaskStatus;
    commands: string[];
  }> = [
    { name: "a local Finish stays while the issue is still in progress", seen: "open", now: S.dev, status: "done", commands: [] },
    { name: "moved to the hand-off state", seen: "open", now: S.testing, status: "started", commands: ["Finish"] },
    { name: "moved straight to a completed state", seen: "open", now: S.live, status: "ready", commands: ["Finish"] },
    { name: "canceled", seen: "open", now: S.discarded, status: "started", commands: ["Finish"] },
    { name: "marked as duplicate", seen: "open", now: S.duplicate, status: "started", commands: ["Finish"] },
    { name: "sent back from testing", seen: "handedOff", now: S.dev, status: "done", commands: ["Reopen"] },
    { name: "sent back to the backlog", seen: "handedOff", now: S.backlog, status: "done", commands: ["Reopen"] },
    { name: "deployed after testing", seen: "handedOff", now: S.live, status: "done", commands: [] },
    { name: "sent back, but reopened locally already", seen: "handedOff", now: S.dev, status: "started", commands: [] },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const steps = plan({ linkedIssues: [issue(1, { state: c.now })], links: [link(1, c.seen)], tasks: [local(1, c.status)] });
      expect(steps.flatMap((step) => step.commands.map((command) => command._tag))).toEqual(c.commands);
    });
  }
});

test("title and description follow Linear field by field, and an unchanged issue writes nothing", () => {
  const steps = plan({
    linkedIssues: [issue(1, { title: "  Renamed in Linear " }), issue(2)],
    links: [link(1, "open"), link(2, "open")],
    tasks: [local(1, "started"), local(2, "started")],
  });
  expect(steps).toEqual([
    {
      issueId: "issue-1",
      identifier: "ENG-1",
      taskId: "linear:issue-1",
      commands: [{ _tag: "UpdateTask", taskId: "linear:issue-1", title: "Renamed in Linear" }],
      link: { _tag: "Put", remote: snapshot(1, "open", { title: "Renamed in Linear" }) },
    },
  ]);
});

test("an issue no longer mine takes its task along when no time was tracked on it, and is booked when there was", () => {
  const WEB = { teamId: "web", assigneeId: null };
  const cases: Array<[LinearIssue, boolean]> = [
    [issue(1, { assigneeId: "user-other" }), false],
    [issue(2, { assigneeId: "user-other" }), true],
    [issue(3, WEB), false],
    [issue(4, WEB), true],
    [issue(5, { archived: true }), false],
    [issue(6, { archived: true }), true],
    // Still mine: unassigned in a picked team, or mine and done without any time.
    [issue(7, { teamId: "eng", assigneeId: null }), false],
    [issue(8, { state: S.live }), false],
  ];
  const steps = plan({
    unassignedTeamIds: ["eng"],
    linkedIssues: cases.map(([i]) => i),
    // Issues 9 and 10 are gone from Linear: deleted, or out of reach.
    links: [...cases.map((_, n) => link(n + 1, "open")), link(9, "open"), link(10, "open")],
    tasks: [
      ...cases.map(([, tracked], n) => local(n + 1, "ready", { tracked })),
      local(9, "ready", { tracked: false }),
      local(10, "started", { tracked: true }),
    ],
  });
  const removed = (n: number) => ({
    issueId: `issue-${n}`,
    identifier: `ENG-${n}`,
    taskId: `linear:issue-${n}`,
    commands: [{ _tag: "DeleteTask", taskId: `linear:issue-${n}` }],
    link: { _tag: "Remove" },
  });
  // With time it stays linked, out of the list: booked, so it shows only on the days with time.
  const booked = (n: number) => ({
    issueId: `issue-${n}`,
    identifier: `ENG-${n}`,
    taskId: `linear:issue-${n}`,
    commands: [{ _tag: "SetPresence", taskId: `linear:issue-${n}`, presence: "booked" }],
    link: null,
  });
  expect(steps).toEqual([
    removed(1),
    booked(2),
    removed(3),
    booked(4),
    removed(5),
    booked(6),
    {
      issueId: "issue-8",
      identifier: "ENG-8",
      taskId: "linear:issue-8",
      commands: [{ _tag: "Finish", taskId: "linear:issue-8" }],
      link: { _tag: "Put", remote: snapshot(8, "handedOff", { stateName: S.live.name }) },
    },
    removed(9),
    booked(10),
  ]);
});

test("a link detached by an earlier version follows its issue again", () => {
  const steps = plan({
    linkedIssues: [
      issue(1, { assigneeId: "user-other", title: "Renamed in Linear" }),
      issue(2, { state: S.testing }),
      // Unchanged since it was detached: only the link is written.
      issue(3),
    ],
    links: [link(1, "open", "detached"), link(2, "open", "detached"), link(3, "open", "detached")],
    tasks: [local(1, "started"), local(2, "started"), local(3, "started")],
  });
  expect(steps).toEqual([
    {
      issueId: "issue-1",
      identifier: "ENG-1",
      taskId: "linear:issue-1",
      commands: [
        { _tag: "UpdateTask", taskId: "linear:issue-1", title: "Renamed in Linear" },
        // Someone else's now, with time: out of the list.
        { _tag: "SetPresence", taskId: "linear:issue-1", presence: "booked" },
      ],
      link: { _tag: "Put", remote: snapshot(1, "open", { title: "Renamed in Linear" }) },
    },
    {
      issueId: "issue-2",
      identifier: "ENG-2",
      taskId: "linear:issue-2",
      commands: [{ _tag: "Finish", taskId: "linear:issue-2" }],
      link: { _tag: "Put", remote: snapshot(2, "handedOff") },
    },
    {
      issueId: "issue-3",
      identifier: "ENG-3",
      taskId: "linear:issue-3",
      commands: [],
      link: { _tag: "Put", remote: snapshot(3, "open") },
    },
  ]);
});

test("a booked task stays while its issue is not mine, even before Everhour's time has arrived on it", () => {
  const steps = plan({
    linkedIssues: [issue(1, { assigneeId: null, teamId: "web" })],
    links: [link(1, "open")],
    tasks: [local(1, "ready", { tracked: false, presence: "booked" })],
  });
  expect(steps).toEqual([]);
});
