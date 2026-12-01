import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/*
 * Linear's GraphQL API, read-only: this module only sends queries. Every
 * document here was checked against api.linear.app (it validates queries
 * before it checks the key). Results come back normalized, so the sync does
 * not depend on Linear's response shapes.
 */

const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";

export interface LinearViewer {
  readonly id: string;
  readonly name: string;
  readonly organizationName: string;
}

export const LinearTeam = Schema.Struct({ id: Schema.String, key: Schema.String, name: Schema.String });
export type LinearTeam = typeof LinearTeam.Type;

export interface LinearIssue {
  readonly id: string;
  /** Readable key, e.g. `ENG-58`. */
  readonly identifier: string;
  readonly url: string;
  readonly title: string;
  readonly description: string | null;
  readonly state: { readonly id: string; readonly name: string; readonly type: string };
  readonly teamId: string;
  readonly assigneeId: string | null;
  /** Archived or in the trash. */
  readonly archived: boolean;
  /** Points on the team's scale, not time. */
  readonly estimate: number | null;
  readonly labels: ReadonlyArray<string>;
}

/** A workflow state of type `started`, with its order within the team. */
export const LinearStartedState = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  name: Schema.String,
  position: Schema.Number,
});
export type LinearStartedState = typeof LinearStartedState.Type;

/**
 * `unauthorized` (401): the key is wrong or revoked. `forbidden` (403): the
 * key lacks a permission or access to a team. `rateLimited` (429): Linear asks
 * to wait `retryAfterMs` if it said how long. `unavailable`: network or server
 * trouble, worth retrying later. `invalidResponse`: Linear answered with
 * something this client does not understand.
 */
export class LinearError extends Schema.TaggedError<LinearError>()("LinearError", {
  reason: Schema.Literals(["unauthorized", "forbidden", "rateLimited", "unavailable", "invalidResponse"]),
  message: Schema.String,
  retryAfterMs: Schema.optionalKey(Schema.Number),
}) {}

const KEY_PLACE = "Linear under Settings, Security & access";

/** What a refused or limited request says, so the user knows what to do. */
export const linearErrorMessages = {
  unauthorized: `Linear did not accept the API key. It may be mistyped or revoked: create a new one in ${KEY_PLACE}.`,
  forbidden: `The API key may not read this. Give it the Read permission and access to your teams in ${KEY_PLACE}.`,
  rateLimited: (retryAfterMs: number) =>
    `Linear asks linday to slow down. It tries again in ${Math.max(1, Math.ceil(retryAfterMs / 60_000))} min.`,
} as const;

/**
 * How long Linear asks to wait, from a `Retry-After` header in seconds or as
 * an HTTP date (against `nowMs`); `undefined` when it does not say.
 */
export const retryAfterMs = (header: string | undefined, nowMs: number): number | undefined => {
  if (header === undefined || header.trim() === "") return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  return Option.getOrUndefined(
    Option.map(DateTime.make(header), (at) => Math.max(0, DateTime.toEpochMillis(at) - nowMs)),
  );
};

export type LinearKey = Redacted.Redacted<string>;

export class LinearApi extends Context.Service<
  LinearApi,
  {
    viewer(key: LinearKey): Effect.Effect<LinearViewer, LinearError>;
    teams(key: LinearKey): Effect.Effect<ReadonlyArray<LinearTeam>, LinearError>;
    /**
     * Unstarted and started issues assigned to the key's user, plus unassigned
     * ones in `unassignedTeamIds`.
     */
    candidates(key: LinearKey, unassignedTeamIds: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<LinearIssue>, LinearError>;
    /** The issues with these ids, archived ones included; issues that no longer exist are missing. */
    issues(key: LinearKey, ids: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<LinearIssue>, LinearError>;
    /** The issues with these keys (`WEB-2`), archived ones included; keys without an issue are missing. */
    issuesByKey(key: LinearKey, identifiers: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<LinearIssue>, LinearError>;
    startedStates(key: LinearKey, teamIds: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<LinearStartedState>, LinearError>;
  }
>()("linday/integrations/LinearApi") {
  static readonly layer = Layer.effect(
    LinearApi,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      const query = Effect.fnUntraced(function* <S extends Schema.Constraint>(
        key: LinearKey,
        document: string,
        variables: Record<string, unknown>,
        data: S,
      ): Effect.fn.Return<S["Type"], LinearError, S["DecodingServices"]> {
        const response = yield* HttpClientRequest.post(LINEAR_GRAPHQL_URL).pipe(
          HttpClientRequest.setHeader("authorization", Redacted.value(key)),
          HttpClientRequest.bodyJsonUnsafe({ query: document, variables }),
          client.execute,
          Effect.mapError((error) => new LinearError({ reason: "unavailable", message: error.message })),
        );
        const json = yield* response.json.pipe(Effect.orElseSucceed(() => null));
        const body = yield* Schema.decodeUnknownEffect(Envelope)(json).pipe(
          Effect.orElseSucceed((): typeof Envelope.Type => ({})),
        );
        const errors = body.errors ?? [];
        const codes = errors.map((error) => error.extensions?.code);
        if (response.status === 401 || codes.includes("AUTHENTICATION_ERROR")) {
          return yield* new LinearError({ reason: "unauthorized", message: linearErrorMessages.unauthorized });
        }
        if (response.status === 403 || codes.includes("FORBIDDEN")) {
          return yield* new LinearError({ reason: "forbidden", message: linearErrorMessages.forbidden });
        }
        if (response.status === 429 || codes.includes("RATELIMITED")) {
          const wait = retryAfterMs(response.headers["retry-after"], yield* Clock.currentTimeMillis);
          return yield* new LinearError({
            reason: "rateLimited",
            message: linearErrorMessages.rateLimited(wait ?? RATE_LIMIT_BACKOFF_MS),
            ...(wait === undefined ? {} : { retryAfterMs: wait }),
          });
        }
        if (response.status >= 500) {
          return yield* new LinearError({ reason: "unavailable", message: `Linear is not available (${response.status}).` });
        }
        if (errors.length > 0 || response.status >= 400) {
          const message = errors.map((error) => error.message).join("; ") || `HTTP ${response.status}`;
          return yield* new LinearError({ reason: "invalidResponse", message });
        }
        return yield* Schema.decodeUnknownEffect(data)(body.data).pipe(
          Effect.mapError((error) => new LinearError({ reason: "invalidResponse", message: error.message })),
        );
      });

      /** Every node of a connection, following its cursor. */
      const allPages = Effect.fnUntraced(function* <N extends Schema.Constraint>(
        key: LinearKey,
        document: string,
        variables: Record<string, unknown>,
        field: string,
        node: N,
      ): Effect.fn.Return<Array<N["Type"]>, LinearError, N["DecodingServices"]> {
        const Page = Schema.Record(Schema.String, Connection(node));
        const nodes: Array<N["Type"]> = [];
        let after: string | null = null;
        do {
          const page: Readonly<Record<string, ConnectionPage<N["Type"]>>> = yield* query(
            key,
            document,
            { ...variables, after },
            Page,
          );
          const connection: ConnectionPage<N["Type"]> | undefined = page[field];
          if (connection === undefined) {
            return yield* new LinearError({ reason: "invalidResponse", message: `No ${field} in the response.` });
          }
          nodes.push(...connection.nodes);
          after = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
        } while (after !== null);
        return nodes;
      });

      return LinearApi.of({
        viewer: Effect.fn("LinearApi.viewer")(function* (key: LinearKey) {
          const data = yield* query(key, VIEWER, {}, ViewerData);
          return { id: data.viewer.id, name: data.viewer.name, organizationName: data.organization.name };
        }),
        teams: Effect.fn("LinearApi.teams")(function* (key: LinearKey) {
          return yield* allPages(key, TEAMS, {}, "teams", TeamNode);
        }),
        candidates: Effect.fn("LinearApi.candidates")(function* (key: LinearKey, unassignedTeamIds: ReadonlyArray<string>) {
          const mine = { assignee: { isMe: { eq: true } } };
          const unassigned = { and: [{ assignee: { null: true } }, { team: { id: { in: unassignedTeamIds } } }] };
          const filter = {
            and: [
              { state: { type: { in: ["unstarted", "started"] } } },
              { or: unassignedTeamIds.length === 0 ? [mine] : [mine, unassigned] },
            ],
          };
          const nodes = yield* allPages(key, CANDIDATES, { filter }, "issues", IssueNode);
          return nodes.map(normalizeIssue);
        }),
        issues: Effect.fn("LinearApi.issues")(function* (key: LinearKey, ids: ReadonlyArray<string>) {
          const issues: LinearIssue[] = [];
          for (let i = 0; i < ids.length; i += PAGE) {
            const nodes = yield* allPages(key, ISSUES_BY_ID, { ids: ids.slice(i, i + PAGE) }, "issues", IssueNode);
            issues.push(...nodes.map(normalizeIssue));
          }
          return issues;
        }),
        issuesByKey: Effect.fn("LinearApi.issuesByKey")(function* (key: LinearKey, identifiers: ReadonlyArray<string>) {
          // A key is a team key and a number; Linear filters by both, not by the key itself.
          const keys = identifiers.flatMap((identifier) => {
            const match = /^([A-Za-z][A-Za-z0-9_]*)-(\d+)$/.exec(identifier);
            return match === null ? [] : [{ team: { key: { eq: match[1]!.toUpperCase() } }, number: { eq: Number(match[2]) } }];
          });
          const issues: LinearIssue[] = [];
          for (let i = 0; i < keys.length; i += PAGE) {
            const filter = { or: keys.slice(i, i + PAGE) };
            const nodes = yield* allPages(key, ISSUES_BY_KEY, { filter }, "issues", IssueNode);
            issues.push(...nodes.map(normalizeIssue));
          }
          return issues;
        }),
        startedStates: Effect.fn("LinearApi.startedStates")(function* (key: LinearKey, teamIds: ReadonlyArray<string>) {
          if (teamIds.length === 0) return [];
          const nodes = yield* allPages(key, STARTED_STATES, { teamIds }, "workflowStates", StateNode);
          return nodes.map((state) => ({ id: state.id, teamId: state.team.id, name: state.name, position: state.position }));
        }),
      });
    }),
  );

  /** The API over the browser's `fetch`. */
  static readonly live = LinearApi.layer.pipe(Layer.provide(FetchHttpClient.layer));
}

/** How long to wait after a rate limit when Linear does not say. */
export const RATE_LIMIT_BACKOFF_MS = 5 * 60_000;

/** Page size; Linear allows up to 250. */
const PAGE = 100;

const GraphQLError = Schema.Struct({
  message: Schema.String,
  extensions: Schema.optional(Schema.Struct({ code: Schema.optional(Schema.String) })),
});
const Envelope = Schema.Struct({
  data: Schema.optional(Schema.Unknown),
  errors: Schema.optional(Schema.Array(GraphQLError)),
});

interface ConnectionPage<A> {
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
  readonly nodes: ReadonlyArray<A>;
}

const Connection = <N extends Schema.Constraint>(node: N) =>
  Schema.Struct({
    pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean, endCursor: Schema.NullOr(Schema.String) }),
    nodes: Schema.Array(node),
  });

const ViewerData = Schema.Struct({
  viewer: Schema.Struct({ id: Schema.String, name: Schema.String }),
  organization: Schema.Struct({ name: Schema.String }),
});

const TeamNode = Schema.Struct({ id: Schema.String, key: Schema.String, name: Schema.String });

const StateNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  position: Schema.Number,
  team: Schema.Struct({ id: Schema.String }),
});

const IssueNode = Schema.Struct({
  id: Schema.String,
  identifier: Schema.String,
  url: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  archivedAt: Schema.NullOr(Schema.String),
  trashed: Schema.NullOr(Schema.Boolean),
  estimate: Schema.NullOr(Schema.Number),
  state: Schema.Struct({ id: Schema.String, name: Schema.String, type: Schema.String }),
  team: Schema.Struct({ id: Schema.String }),
  assignee: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  labels: Schema.Struct({ nodes: Schema.Array(Schema.Struct({ name: Schema.String })) }),
});

const normalizeIssue = (node: typeof IssueNode.Type): LinearIssue => ({
  id: node.id,
  identifier: node.identifier,
  url: node.url,
  title: node.title,
  description: node.description === "" ? null : node.description,
  state: node.state,
  teamId: node.team.id,
  assigneeId: node.assignee?.id ?? null,
  archived: node.archivedAt !== null || node.trashed === true,
  estimate: node.estimate,
  labels: node.labels.nodes.map((label) => label.name),
});

const PAGE_INFO = "pageInfo { hasNextPage endCursor }";

const ISSUE_FIELDS = `fragment IssueFields on Issue {
  id identifier url title description archivedAt trashed estimate
  state { id name type } team { id } assignee { id } labels(first: 20) { nodes { name } }
}`;

const VIEWER = "query Viewer { viewer { id name } organization { name } }";

const TEAMS = `query Teams($after: String) {
  teams(first: ${PAGE}, after: $after) { ${PAGE_INFO} nodes { id key name } }
}`;

const CANDIDATES = `query Candidates($filter: IssueFilter!, $after: String) {
  issues(first: ${PAGE}, after: $after, filter: $filter) { ${PAGE_INFO} nodes { ...IssueFields } }
}
${ISSUE_FIELDS}`;

const ISSUES_BY_ID = `query IssuesById($ids: [ID!]!, $after: String) {
  issues(first: ${PAGE}, after: $after, includeArchived: true, filter: { id: { in: $ids } }) {
    ${PAGE_INFO} nodes { ...IssueFields }
  }
}
${ISSUE_FIELDS}`;

export const ISSUES_BY_KEY = `query IssuesByKey($filter: IssueFilter!, $after: String) {
  issues(first: ${PAGE}, after: $after, includeArchived: true, filter: $filter) { ${PAGE_INFO} nodes { ...IssueFields } }
}
${ISSUE_FIELDS}`;

export const STARTED_STATES = `query StartedStates($teamIds: [ID!]!, $after: String) {
  workflowStates(first: ${PAGE}, after: $after, filter: { type: { eq: "started" }, team: { id: { in: $teamIds } } }) {
    ${PAGE_INFO} nodes { id name position team { id } }
  }
}`;
