import { describe, expect, test } from "bun:test";
import type { TaskStatus } from "@linday/shared";
import type { LinearIssue, LinearStartedState } from "./LinearApi";
import {
  type HandOffChoices,
  handOffStateIds,
  isMine,
  type Link,
  type LocalTask,
  type Phase,
  planFollow,
  planSync,
  type PointMinutes,
  type RemoteSnapshot,
  taskIdOf,
} from "./plan";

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

const started = (state: { id: string; name: string }, teamId: string, position: number): LinearStartedState => ({
  id: state.id,
  teamId,
  name: state.name,
  position,
});

const startedStates: LinearStartedState[] = [started(S.testing, "eng", 3), started(S.dev, "eng", 1), started(S.review, "eng", 2)];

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
  {
    title: `Issue ${n}`,
    description: null,
    status,
    running: false,
    tracked: status !== "ready",
    presence: "listed",
    estimateMinutes: null,
    ...overrides,
  },
];

/** What the candidates query returns of `issues`: mine or unassigned in a picked team, unstarted or started. */
const inScope = (issues: ReadonlyArray<LinearIssue>, unassignedTeamIds: ReadonlyArray<string>) =>
  issues.filter((i) => isMine(i, ME, new Set(unassignedTeamIds)) && (i.state.type === "unstarted" || i.state.type === "started"));

const plan = (input: {
  candidates?: LinearIssue[];
  linkedIssues?: LinearIssue[];
  links?: Link[];
  tasks?: Array<[string, LocalTask]>;
  unassignedTeamIds?: string[];
  startedStates?: LinearStartedState[];
  handOff?: HandOffChoices;
  pointMinutes?: PointMinutes;
}) =>
  planSync({
    viewerId: ME,
    unassignedTeamIds: input.unassignedTeamIds ?? [],
    // Linear answers the candidates query with every issue in scope, linked or not.
    candidates: input.candidates ?? inScope(input.linkedIssues ?? [], input.unassignedTeamIds ?? []),
    linkedIssues: input.linkedIssues ?? [],
    startedStates: input.startedStates ?? startedStates,
    handOff: input.handOff ?? {},
    pointMinutes: input.pointMinutes ?? {},
    links: input.links ?? [],
    tasks: new Map(input.tasks ?? []),
  });

test("the hand-off state is each team's last started state by position", () => {
  const states: LinearStartedState[] = [
    { id: "eng-dev", teamId: "eng", name: "In Progress", position: 10 },
    { id: "web-testing", teamId: "web", name: "Testing", position: 4 },
    { id: "eng-testing", teamId: "eng", name: "Testing", position: 30 },
    { id: "web-dev", teamId: "web", name: "In Progress", position: 2 },
    { id: "eng-review", teamId: "eng", name: "Code Review", position: 20 },
  ];
  expect([...handOffStateIds(states)].sort()).toEqual(["eng-testing", "web-testing"]);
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
      commands: [{ _tag: "CreateTask", id: "linear:issue-1", title: "Issue 1", description: "Export invoices as CSV" }],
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

describe("where work ends in a team", () => {
  // OPS has Linear's default workflow: one started state.
  const OPS = {
    ready: { id: "ops-ready", name: "Todo", type: "unstarted" },
    dev: { id: "ops-dev", name: "In Progress", type: "started" },
    done: { id: "ops-done", name: "Done", type: "completed" },
  } as const;
  const opsIssue = (n: number, state: LinearIssue["state"]) =>
    issue(n, { identifier: `OPS-${n}`, url: `https://linear.app/acme/issue/OPS-${n}`, teamId: "ops", state });
  const opsStates = [started(OPS.dev, "ops", 1)];
  const both = [...startedStates, ...opsStates];
  const imported = (steps: ReturnType<typeof plan>) =>
    steps.filter((step) => step.commands.some((command) => command._tag === "CreateTask")).map((step) => step.identifier);

  test("each team's started state from which on an issue is handed off, per choice", () => {
    const web = [
      started({ id: "web-dev", name: "In Progress" }, "web", 1),
      started({ id: "web-testing", name: "Testing" }, "web", 2),
    ];
    const all = [...both, ...web];
    const ids = (choices: HandOffChoices, states = all) => [...handOffStateIds(states, choices)].sort();
    // Automatic: the last of two or more; a team with one has none.
    expect(ids({})).toEqual(["eng-testing", "web-testing"]);
    // None in ENG; WEB stays automatic.
    expect(ids({ eng: "none" })).toEqual(["web-testing"]);
    // A middle state: it and every started state after it.
    expect(ids({ eng: { stateId: S.review.id } })).toEqual(["eng-review", "eng-testing", "web-testing"]);
    // A team's only started state, when chosen.
    expect(ids({ ops: { stateId: OPS.dev.id } })).toEqual(["eng-testing", "ops-dev", "web-testing"]);
    // A chosen state that is gone, or of another team, counts as automatic.
    expect(ids({ eng: { stateId: "eng-deleted" }, web: { stateId: S.review.id } })).toEqual(["eng-testing", "web-testing"]);
    // No started state at all: nothing.
    expect(ids({}, [])).toEqual([]);
  });

  test("a team with one started state imports its issues in progress and finishes them only when completed", () => {
    expect(imported(plan({ candidates: [opsIssue(1, OPS.ready), opsIssue(2, OPS.dev)], startedStates: both }))).toEqual([
      "OPS-1",
      "OPS-2",
    ]);
    const seen = { ...link(2, "open"), remote: { ...snapshot(2, "open"), identifier: "OPS-2", url: opsIssue(2, OPS.dev).url } };
    const commands = (now: LinearIssue["state"]) =>
      plan({ linkedIssues: [opsIssue(2, now)], links: [seen], tasks: [local(2, "started")], startedStates: both }).flatMap(
        (step) => step.commands.map((command) => command._tag),
      );
    expect(commands(OPS.dev)).toEqual([]);
    expect(commands(OPS.done)).toEqual(["Finish"]);
  });

  test("with none chosen, only completed, canceled and duplicate issues finish a task", () => {
    const handOff: HandOffChoices = { eng: "none" };
    expect(imported(plan({ candidates: [issue(3, { state: S.testing })], handOff }))).toEqual(["ENG-3"]);
    const commands = (now: LinearIssue["state"]) =>
      plan({ linkedIssues: [issue(1, { state: now })], links: [link(1, "open")], tasks: [local(1, "started")], handOff }).flatMap(
        (step) => step.commands.map((command) => command._tag),
      );
    expect(commands(S.testing)).toEqual([]);
    expect(commands(S.discarded)).toEqual(["Finish"]);
  });

  test("with a middle state chosen, an issue moving into it finishes the task and moving out reopens it", () => {
    const handOff: HandOffChoices = { eng: { stateId: S.review.id } };
    expect(imported(plan({ candidates: [issue(1, { state: S.dev }), issue(2, { state: S.review })], handOff }))).toEqual([
      "ENG-1",
    ]);
    const commands = (seen: Phase, now: LinearIssue["state"], status: TaskStatus) =>
      plan({ linkedIssues: [issue(1, { state: now })], links: [link(1, seen)], tasks: [local(1, status)], handOff }).flatMap(
        (step) => step.commands.map((command) => command._tag),
      );
    expect(commands("open", S.review, "started")).toEqual(["Finish"]);
    expect(commands("open", S.testing, "started")).toEqual(["Finish"]);
    expect(commands("handedOff", S.dev, "done")).toEqual(["Reopen"]);
  });

  test("two teams with different choices are judged each by its own", () => {
    const steps = plan({
      candidates: [issue(1, { state: S.testing }), opsIssue(2, OPS.dev)],
      startedStates: both,
      handOff: { eng: "none", ops: { stateId: OPS.dev.id } },
    });
    expect(imported(steps)).toEqual(["ENG-1"]);
  });

  test("an issue Everhour has time on is finished at once only when past its team's hand-off", () => {
    const follow = (state: LinearIssue["state"], handOff: HandOffChoices = {}) =>
      planFollow({ issues: [opsIssue(4, state)], startedStates: both, handOff, links: [], tasks: new Map() }).flatMap((step) =>
        step.commands.map((command) => command._tag),
      );
    expect(follow(OPS.dev)).toEqual(["CreateTask"]);
    expect(follow(OPS.dev, { ops: { stateId: OPS.dev.id } })).toEqual(["CreateTask", "Finish"]);
  });
});

describe("an issue's estimate as the task's time estimate", () => {
  // One point is two hours in ENG; WEB has no rule.
  const pointMinutes: PointMinutes = { eng: 120 };
  const linked = (n: number, remote: Partial<RemoteSnapshot>): Link => ({
    ...link(n, "open"),
    remote: snapshot(n, "open", remote),
  });
  const estimates = (steps: ReturnType<typeof plan>) =>
    steps.map((step) => ({
      commands: step.commands,
      set: step.link?._tag === "Put" ? (step.link.remote.estimateMinutes ?? null) : undefined,
    }));

  test("a new issue's task starts with its points in minutes; without a rule or an estimate it has none", () => {
    const steps = plan({
      candidates: [issue(1, { estimate: 3 }), issue(2, { estimate: 3, teamId: "web" }), issue(3), issue(4, { estimate: 0.5 })],
      pointMinutes,
    });
    expect(estimates(steps)).toEqual([
      {
        commands: [{ _tag: "CreateTask", id: "linear:issue-1", title: "Issue 1", description: null, estimateMinutes: 360 }],
        set: 360,
      },
      { commands: [{ _tag: "CreateTask", id: "linear:issue-2", title: "Issue 2", description: null }], set: null },
      { commands: [{ _tag: "CreateTask", id: "linear:issue-3", title: "Issue 3", description: null }], set: null },
      {
        commands: [{ _tag: "CreateTask", id: "linear:issue-4", title: "Issue 4", description: null, estimateMinutes: 60 }],
        set: 60,
      },
    ]);
  });

  test("it fills a task without an estimate and follows the issue, but leaves an estimate the user changed", () => {
    const steps = plan({
      linkedIssues: [
        issue(1, { estimate: 2 }), // no estimate yet: filled
        issue(2, { estimate: 5 }), // was 3 points, set by the sync: follows to 5
        issue(3, { estimate: 5 }), // was 3 points, the user made it 90 minutes: stays
        issue(4, { estimate: 3 }), // set by the sync and unchanged: nothing to write
        issue(5, { estimate: null }), // estimate removed in Linear: the task keeps it, still Linear's
        issue(6, { estimate: 5 }), // was 3 points, the user took the estimate away: stays away
      ],
      links: [
        linked(1, {}),
        linked(2, { estimate: 3, estimateMinutes: 360 }),
        linked(3, { estimate: 3, estimateMinutes: 360 }),
        linked(4, { estimate: 3, estimateMinutes: 360 }),
        linked(5, { estimate: 3, estimateMinutes: 360 }),
        linked(6, { estimate: 3, estimateMinutes: 360 }),
      ],
      tasks: [
        local(1, "started"),
        local(2, "started", { estimateMinutes: 360 }),
        local(3, "started", { estimateMinutes: 90 }),
        local(4, "started", { estimateMinutes: 360 }),
        local(5, "started", { estimateMinutes: 360 }),
        local(6, "started"),
      ],
      pointMinutes,
    });
    expect(steps.map((step) => [step.identifier, ...estimates([step])])).toEqual([
      ["ENG-1", { commands: [{ _tag: "UpdateTask", taskId: "linear:issue-1", estimateMinutes: 240 }], set: 240 }],
      ["ENG-2", { commands: [{ _tag: "UpdateTask", taskId: "linear:issue-2", estimateMinutes: 600 }], set: 600 }],
      // The link remembers what the sync set, so the user's own is still told apart next time.
      ["ENG-3", { commands: [], set: 360 }],
      ["ENG-5", { commands: [], set: 360 }],
      ["ENG-6", { commands: [], set: 360 }],
    ]);
  });

  test("a sync right after one that set estimates writes nothing", () => {
    const first = plan({
      linkedIssues: [issue(1, { estimate: 2 })],
      links: [linked(1, {})],
      tasks: [local(1, "started")],
      pointMinutes,
    });
    const put = first[0]?.link;
    expect(put?._tag).toBe("Put");
    const again = plan({
      linkedIssues: [issue(1, { estimate: 2 })],
      links: [{ ...link(1, "open"), remote: put?._tag === "Put" ? put.remote : snapshot(1, "open") }],
      tasks: [local(1, "started", { estimateMinutes: 240 })],
      pointMinutes,
    });
    expect(again).toEqual([]);
  });

  test("a task a backup brought back without its link is Linear's again when it holds the issue's estimate", () => {
    // No link yet: 360 is what three points are worth, 90 is not.
    const relinked = plan({
      candidates: [issue(1, { estimate: 3 }), issue(2, { estimate: 3 })],
      tasks: [local(1, "started", { estimateMinutes: 360 }), local(2, "started", { estimateMinutes: 90 })],
      pointMinutes,
    });
    expect(estimates(relinked)).toEqual([
      { commands: [], set: 360 },
      { commands: [], set: null },
    ]);
  });

  test("an issue moved back gets its estimate with the reopening; one handed off is finished without one", () => {
    const steps = plan({
      linkedIssues: [issue(1, { estimate: 5 }), issue(2, { estimate: 3, state: S.testing })],
      links: [
        { ...link(1, "handedOff"), remote: snapshot(1, "handedOff", { estimate: 3, estimateMinutes: 360 }) },
        linked(2, { estimate: 3 }),
      ],
      tasks: [local(1, "done", { estimateMinutes: 360 }), local(2, "started")],
      pointMinutes,
    });
    expect(estimates(steps)).toEqual([
      {
        commands: [
          { _tag: "UpdateTask", taskId: "linear:issue-1", estimateMinutes: 600 },
          { _tag: "Reopen", taskId: "linear:issue-1" },
        ],
        set: 600,
      },
      { commands: [{ _tag: "Finish", taskId: "linear:issue-2" }], set: null },
    ]);
  });

  test("a changed rule reaches the estimates the sync set, and a rule taken away leaves them", () => {
    const input = {
      linkedIssues: [issue(1, { estimate: 3 })],
      links: [linked(1, { estimate: 3, estimateMinutes: 360 })],
      tasks: [local(1, "started", { estimateMinutes: 360 })],
    };
    expect(estimates(plan({ ...input, pointMinutes: { eng: 60 } }))).toEqual([
      { commands: [{ _tag: "UpdateTask", taskId: "linear:issue-1", estimateMinutes: 180 }], set: 180 },
    ]);
    expect(plan({ ...input, pointMinutes: {} })).toEqual([]);
  });

  test("a finished task and a booked one keep their estimate", () => {
    const other = { assigneeId: "user-other" };
    const steps = plan({
      linkedIssues: [issue(1, { estimate: 3 }), issue(2, { estimate: 3, ...other })],
      links: [linked(1, { estimate: 3 }), linked(2, { estimate: 3 })],
      tasks: [local(1, "done"), local(2, "started", { presence: "booked" })],
      pointMinutes,
    });
    expect(steps).toEqual([]);
  });
});
