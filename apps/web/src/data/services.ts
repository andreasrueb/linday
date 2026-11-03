import * as Layer from "effect/Layer";
import { Admin } from "./Admin";
import { CycleItems } from "./CycleItems";
import { Cycles } from "./Cycles";
import { Labels } from "./Labels";
import { Stats } from "./Stats";
import { Tasks } from "./Tasks";
import { TimeEntries } from "./TimeEntries";

/** Every data service; needs a migrated `SqlClient`, `SecureRandom`, a time zone and `Reactivity`. */
export const Services = Layer.mergeAll(
  Tasks.layer,
  Labels.layer,
  CycleItems.layer,
  TimeEntries.layer,
  Stats.layer,
  Cycles.layer,
  Admin.layer,
);

export { Admin, CycleItems, Cycles, Labels, Stats, Tasks, TimeEntries };
