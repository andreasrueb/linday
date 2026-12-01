import type { BrowserContext, Page, Route } from "@playwright/test";

/*
 * A fake of Linear's GraphQL API for the browser and the desktop tests
 * (apps/desktop/e2e imports it too).
 */

export const KEY = "lin_api_e2e";
export const ME = "user-me";

type Filter = Record<string, unknown>;

export interface FakeIssue {
  id: string;
  identifier: string;
  title: string;
  state: { id: string; name: string; type: string };
  team: string;
  assignee: string | null;
}

/** OPS keeps Linear's default workflow: one started state. */
export const ONE_STARTED_STATE = "ops";

export const states = (team: string) => ({
  ready: { id: `${team}-ready`, name: "Ready", type: "unstarted" },
  dev: { id: `${team}-dev`, name: "In Progress", type: "started" },
  testing: { id: `${team}-testing`, name: "Testing", type: "started" },
});

/**
 * Linear's GraphQL API as far as linday uses it: answers the queries,
 * evaluates the issue filter, and records any mutation, which a read-only
 * integration must never send. `install` it on a page or a whole browser
 * context; `issues` can change between syncs.
 */
export function fakeLinear(issues: FakeIssue[]) {
  const mutations: string[] = [];
  const node = (issue: FakeIssue) => ({
    id: issue.id,
    identifier: issue.identifier,
    url: `https://linear.app/acme/issue/${issue.identifier}`,
    title: issue.title,
    description: null,
    archivedAt: null,
    trashed: null,
    estimate: null,
    state: issue.state,
    team: { id: issue.team },
    assignee: issue.assignee === null ? null : { id: issue.assignee },
    labels: { nodes: [] },
  });
  const matches = (issue: FakeIssue, filter: Filter): boolean =>
    Object.entries(filter).every(([field, condition]: [string, any]) => {
      switch (field) {
        case "and":
          return condition.every((part: Filter) => matches(issue, part));
        case "or":
          return condition.some((part: Filter) => matches(issue, part));
        case "state":
          return condition.type.in.includes(issue.state.type);
        case "assignee":
          return "null" in condition
            ? (issue.assignee === null) === condition.null
            : (issue.assignee === ME) === condition.isMe.eq;
        case "team":
          return condition.id.in.includes(issue.team);
        default:
          throw new Error(`The fake does not know the issue filter ${field}`);
      }
    });
  const page_ = (nodes: unknown[]) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });

  const handle = async (route: Route) => {
    const request = route.request();
    const { query, variables } = request.postDataJSON() as { query: string; variables: any };
    if (/^\s*mutation/.test(query)) {
      mutations.push(query);
      return route.fulfill({ status: 400, json: { errors: [{ message: "read-only" }] } });
    }
    if (request.headers()["authorization"] !== KEY) {
      // Linear answers a wrong key with HTTP 401 and this error. The status is
      // left at 200 here because the browser logs every 401 as a console error,
      // which fails the test; the client recognizes the code either way.
      return route.fulfill({
        json: {
          errors: [{ message: "Authentication required, not authenticated", extensions: { code: "AUTHENTICATION_ERROR" } }],
        },
      });
    }
    const operation = /query (\w+)/.exec(query)?.[1];
    const data = (() => {
      switch (operation) {
        case "Viewer":
          return { viewer: { id: ME, name: "Test User" }, organization: { name: "Acme" } };
        case "Teams":
          return {
            teams: page_([
              { id: "web", key: "WEB", name: "Website" },
              { id: "eng", key: "ENG", name: "Engineering" },
              { id: ONE_STARTED_STATE, key: "OPS", name: "Operations" },
            ]),
          };
        case "Candidates":
          return { issues: page_(issues.filter((issue) => matches(issue, variables.filter)).map(node)) };
        case "IssuesById":
          return { issues: page_(issues.filter((issue) => variables.ids.includes(issue.id)).map(node)) };
        case "StartedStates":
          return {
            workflowStates: page_(
              (variables.teamIds as string[]).flatMap((team) => {
                const s = states(team);
                const dev = { id: s.dev.id, name: s.dev.name, position: 1, team: { id: team } };
                return team === ONE_STARTED_STATE
                  ? [dev]
                  : [dev, { id: s.testing.id, name: s.testing.name, position: 3, team: { id: team } }];
              }),
            ),
          };
        default:
          throw new Error(`The fake does not know the query ${operation}`);
      }
    })();
    return route.fulfill({ json: { data } });
  };

  return {
    mutations,
    install: async (target: Page | BrowserContext): Promise<void> => {
      await target.route("https://api.linear.app/graphql", handle);
    },
  };
}
