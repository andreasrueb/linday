import * as Migrator from "effect/sql/Migrator";
import m0001 from "./migrations/0001_schema";
import m0002 from "./migrations/0002_integrations";
import m0003 from "./migrations/0003_everhour";

/**
 * Every schema change, in order. Users keep their data across releases, so a
 * change is a new file here; never edit a migration that has shipped.
 */
export const migrations = Migrator.fromRecord({
  "0001_schema": m0001,
  "0002_integrations": m0002,
  "0003_everhour": m0003,
});
