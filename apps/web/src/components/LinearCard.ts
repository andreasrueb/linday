import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { toggled } from "@/lib/utils";
import {
  DisconnectLinear,
  GetLinearConnection,
  GetLinearTeams,
  ReloadLinearTeams,
  SetLinearHandOff,
  SetLinearTeams,
  SyncLinear,
} from "../io/linear";
import { LinearConnection, type LinearTeamStates } from "@/integrations/linear/LinearSync";
import { handOffChoiceOf, handOffOptions, handOffSummary, handOffValue } from "@/lib/handOff";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { ApiKeyForm, linearMessage } from "./ApiKeyForm";
import { ConnectionHeader, DisconnectButton } from "./ConnectionHeader";

// ---------------------------------------------------------------------------
// Connected: sync, the teams whose unassigned issues are mine, where work
// ends in each team, disconnect.
// ---------------------------------------------------------------------------

export const LinearConnectedMessage = UiSchema.TaggedEnum({
  ClickedSync: {},
  ClickedRetryTeams: {},
  ClickedDisconnect: {},
  UpdatedFilter: { value: Schema.String },
  ToggledTeam: { teamId: Schema.String },
  SavedTeams: {},
  ChoseHandOff: { teamId: Schema.String, value: Schema.String },
  SavedHandOff: { teamId: Schema.String },
});
export type LinearConnectedMessage = typeof LinearConnectedMessage.Type;

const LinearConnectedDef = Html.component({
  name: "LinearConnected",
  props: Schema.Struct({ connection: LinearConnection }),
  model: Schema.Struct({
    filter: Schema.String,
    /** The teams as just chosen; shown at once, until the saved choice replaces it. */
    pending: Schema.NullOr(Schema.Array(Schema.String)),
    /** Hand-off values just chosen, by team; shown at once, until the saved choice replaces them. */
    pendingHandOff: Schema.Record(Schema.String, Schema.String),
  }),
  message: LinearConnectedMessage,
  queries: { teams: { query: GetLinearTeams, args: () => ({}) } },
  restore: (model) => ({ ...model, pending: null, pendingHandOff: {} }),
});

const LinearConnectedNoDeps = LinearConnectedDef.make({
  init: () => ({ filter: "", pending: null, pendingHandOff: {} }),
  update: {
    // A sync is a try with Linear too: teams that failed to load are asked for again.
    ClickedSync: ($) =>
      AsyncResult.isFailure($.queries.teams)
        ? $.run(SyncLinear.make(), ReloadLinearTeams.make())
        : $.run(SyncLinear.make()),
    ClickedRetryTeams: ($) => $.run(ReloadLinearTeams.make()),
    ClickedDisconnect: ($) => $.run(DisconnectLinear.make()),
    UpdatedFilter: ($, { value }) => $.evolve({ filter: value }),
    ToggledTeam: ($, { teamId }) => {
      const current = $.model.pending ?? $.props.connection.unassignedTeamIds;
      const next = toggled(current, teamId);
      return $.evolve({ pending: next }).run(
        SetLinearTeams.make({ teamIds: next }).pipe(Command.map(() => LinearConnectedMessage.SavedTeams())),
      );
    },
    // Synced right away, so issues of an unticked team leave the backlog now.
    SavedTeams: ($) => $.evolve({ pending: null }).run(SyncLinear.make()),
    ChoseHandOff: ($, { teamId, value }) =>
      $.evolve({ pendingHandOff: { ...$.model.pendingHandOff, [teamId]: value } }).run(
        SetLinearHandOff.make({ teamId, choice: handOffChoiceOf(value) }).pipe(
          Command.map(() => LinearConnectedMessage.SavedHandOff({ teamId })),
        ),
      ),
    // Synced right away, so issues past the new hand-off finish and those before it come in now.
    SavedHandOff: ($, { teamId }) => {
      const { [teamId]: _saved, ...others } = $.model.pendingHandOff;
      return $.evolve({ pendingHandOff: others }).run(SyncLinear.make());
    },
  },
  view: (h, { filter, pending, pendingHandOff }) => {
    const { connection } = h.props;
    const chosen = new Set(pending ?? connection.unassignedTeamIds);
    return h.div.class("mt-3 flex flex-col gap-4").children(
      ...ConnectionHeader(h, {
        connectedAs: `Connected to ${connection.organizationName} as ${connection.viewerName}.`,
        syncing: h.isRunning(SyncLinear),
        lastSyncAtMs: connection.lastSyncAtMs,
        lastError: connection.lastError,
        onSync: LinearConnectedMessage.ClickedSync(),
      }),
      h.fieldset.class("flex flex-col gap-2").children(
        h.legend.class("text-[12px] font-medium text-foreground").children("Unassigned issues are mine in"),
        h.p
          .class("text-[11px] text-muted-foreground")
          .children(
            "Issues assigned to you are always imported. Pick the teams where unassigned issues are your work too. An issue that is no longer yours leaves the backlog, unless you tracked time on it.",
          ),
        AsyncResult.match(h.queries.teams, {
          onInitial: () => h.p.class("text-[12px] text-muted-foreground").children("Loading teams..."),
          onFailure: ({ cause }) =>
            h.div.class("flex items-center gap-2").children(
              h.p
                .attr("role", "alert")
                .class("text-[12px] text-destructive")
                .children(linearMessage(Cause.squash(cause), "Could not load the teams.")),
              Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
                .disabled(h.isRunning(ReloadLinearTeams))
                .on("click", LinearConnectedMessage.ClickedRetryTeams())
                .children("Retry"),
            ),
          onSuccess: ({ value: teams }) => {
            const needle = filter.trim().toLowerCase();
            const shown = teams
              .filter((team) => needle === "" || `${team.key} ${team.name}`.toLowerCase().includes(needle))
              .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
            return h.div.class("contents").children(
              Input(h, { className: "h-8 text-[12px]" })
                .attrs({ "aria-label": "Filter teams", placeholder: "Filter teams..." })
                .value(filter)
                .on("input", ({ value }) => LinearConnectedMessage.UpdatedFilter({ value })),
              h.div.class("max-h-56 overflow-y-auto rounded border").children(
                shown.map((team) =>
                  h.label
                    .key(team.id)
                    .class(
                      "flex cursor-pointer items-center gap-2 border-b border-border/50 px-2 py-1.5 text-[12px] last:border-b-0 hover:bg-accent/40",
                    )
                    .children(
                      h.input
                        .attr("type", "checkbox")
                        .checked(chosen.has(team.id))
                        .on("change", LinearConnectedMessage.ToggledTeam({ teamId: team.id })),
                      h.span.class("w-12 shrink-0 font-mono text-[11px] text-muted-foreground").children(team.key),
                      h.span.class("truncate").children(team.name),
                    ),
                ),
              ),
            );
          },
        }),
      ),
      AsyncResult.isSuccess(h.queries.teams) &&
        HandOffFieldset(h, {
          teams: h.queries.teams.value.filter(
            (team) => filter.trim() === "" || `${team.key} ${team.name}`.toLowerCase().includes(filter.trim().toLowerCase()),
          ),
          values: (team) => pendingHandOff[team.id] ?? handOffValue(team, connection.handOff?.[team.id]),
        }),
      DisconnectButton(h, LinearConnectedMessage.ClickedDisconnect()),
    );
  },
});

/** Per team, the state from which on an issue's task is done, and what that means in words. */
const HandOffFieldset = (
  h: Html.H<LinearConnectedMessage>,
  options: { readonly teams: ReadonlyArray<LinearTeamStates>; readonly values: (team: LinearTeamStates) => string },
) =>
  h.fieldset.class("flex flex-col gap-2").children(
    h.legend.class("text-[12px] font-medium text-foreground").children("Work ends at"),
    h.p
      .class("text-[11px] text-muted-foreground")
      .children(
        "A task is done when its issue reaches this state or a later one, or is completed or canceled. Automatic picks the last started state of a team with two or more, and none in a team with one.",
      ),
    h.div.class("max-h-56 overflow-y-auto rounded border").children(
      options.teams.map((team) => {
        const value = options.values(team);
        return h.div
          .key(team.id)
          .class("flex flex-col gap-1 border-b border-border/50 px-2 py-1.5 text-[12px] last:border-b-0")
          .children(
            h.div.class("flex items-center gap-2").children(
              h.span.class("w-12 shrink-0 font-mono text-[11px] text-muted-foreground").children(team.key),
              h.span.class("min-w-0 flex-1 truncate").children(team.name),
              h.select
                .attr("aria-label", `Work ends in ${team.key}`)
                .class("h-7 rounded border border-input bg-background px-2 text-[12px] text-foreground")
                .value(value)
                .on("change", ({ value }) => LinearConnectedMessage.ChoseHandOff({ teamId: team.id, value }))
                .children(
                  handOffOptions(team).map((option) =>
                    h.option.key(option.value).attr("value", option.value).children(option.label),
                  ),
                ),
            ),
            h.p.class("text-[11px] text-muted-foreground").children(handOffSummary(team, handOffChoiceOf(value) ?? undefined)),
          );
      }),
    ),
  );

const LinearConnected = LinearConnectedNoDeps.pipe(
  Component.provide([
    GetLinearTeams.layer,
    ReloadLinearTeams.layer,
    SetLinearTeams.layer,
    SetLinearHandOff.layer,
    SyncLinear.layer,
    DisconnectLinear.layer,
  ]),
);

// ---------------------------------------------------------------------------
// The card.
// ---------------------------------------------------------------------------

const LinearCardDef = Html.component({
  name: "LinearCard",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { connection: { query: GetLinearConnection, args: () => ({}) } },
});

/**
 * Connects Linear with a read-only key and chooses whose issues become tasks.
 */
const LinearCardNoDeps = LinearCardDef.make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const connection = Option.getOrNull(AsyncResult.getOrElse(h.queries.connection, Option.none));
    return h.section
      .attr("aria-label", "Linear")
      .class("rounded-lg border bg-card p-5")
      .children(
        h.h3.class("text-[13px] font-semibold text-foreground").children("Linear"),
        h.p
          .class("mt-1 text-[12px] text-muted-foreground")
          .children(
            "Your Linear issues show up as tasks. Title and description come from Linear. Linday only reads from Linear and never changes anything there.",
          ),
        connection === null
          ? ApiKeyForm(h, {
              key: "connect",
              props: {
                service: "linear",
                label: "Personal API key",
                placeholder: "lin_api_...",
                submitLabel: "Connect",
                hint: "Create one in Linear under Settings, Security & access. Give it only the Read permission, and limit it to the teams you need.",
              },
            })
          : LinearConnected(h, { key: "connected", props: { connection } }),
      );
  },
});

export const LinearCard = LinearCardNoDeps.pipe(Component.provide(GetLinearConnection.layer));
