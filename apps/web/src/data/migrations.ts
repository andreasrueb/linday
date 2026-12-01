import * as Migrator from "effect/sql/Migrator";
import m0001 from "./migrations/0001_schema";
import m0002 from "./migrations/0002_integrations";
import m0003 from "./migrations/0003_everhour";
import m0004 from "./migrations/0004_work_schedule";
import m0005 from "./migrations/0005_schedule_times";
import m0006 from "./migrations/0006_schedule_full_time";
import m0007 from "./migrations/0007_time_off";
import m0008 from "./migrations/0008_balance";
import m0009 from "./migrations/0009_everhour_retry";
import m0010 from "./migrations/0010_task_presence";
import m0011 from "./migrations/0011_everhour_account";

/**
 * Every schema change, in order. Users keep their data across releases, so a
 * change is a new file here; never edit a migration that has shipped.
 */
export const migrations = Migrator.fromRecord({
  "0001_schema": m0001,
  "0002_integrations": m0002,
  "0003_everhour": m0003,
  "0004_work_schedule": m0004,
  "0005_schedule_times": m0005,
  "0006_schedule_full_time": m0006,
  "0007_time_off": m0007,
  "0008_balance": m0008,
  "0009_everhour_retry": m0009,
  "0010_task_presence": m0010,
  "0011_everhour_account": m0011,
});
