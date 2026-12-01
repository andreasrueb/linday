import { automaticHandOff, type HandOffChoice, handOffState } from "@/integrations/linear/plan";
import type { LinearTeamStates } from "@/integrations/linear/LinearSync";

/*
 * The hand-off choice of a Linear team as Settings shows it: one select per
 * team, whose value is "automatic", "none" or a started state's id.
 */

export const AUTOMATIC = "automatic";
export const NONE = "none";

/** The select's value for `choice`; a chosen state the team no longer has shows as automatic, as the sync treats it. */
export const handOffValue = (team: LinearTeamStates, choice: HandOffChoice | undefined): string =>
  choice === undefined
    ? AUTOMATIC
    : choice === NONE
      ? NONE
      : team.startedStates.some((state) => state.id === choice.stateId)
        ? choice.stateId
        : AUTOMATIC;

/** The choice a select value stands for; `null` is automatic. */
export const handOffChoiceOf = (value: string): HandOffChoice | null =>
  value === AUTOMATIC ? null : value === NONE ? NONE : { stateId: value };

/** The options of a team's select, automatic naming the state it stands for now. */
export const handOffOptions = (team: LinearTeamStates): ReadonlyArray<{ readonly value: string; readonly label: string }> => {
  const automatic = automaticHandOff(team.startedStates);
  return [
    { value: AUTOMATIC, label: `Automatic (${automatic === null ? "no state" : automatic.name})` },
    { value: NONE, label: "No state" },
    ...team.startedStates.map((state) => ({ value: state.id, label: state.name })),
  ];
};

/** What ends work in the team under `choice`, in words. */
export const handOffSummary = (team: LinearTeamStates, choice: HandOffChoice | undefined): string => {
  const state = handOffState(team.startedStates, choice);
  return state === null
    ? "A task is done when its issue is completed or canceled."
    : `A task is done when its issue reaches ${state.name} or a later state.`;
};
