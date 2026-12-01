import { expect, test } from "bun:test";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { LinearConnection } from "@/integrations/linear/LinearSync";
import { createsTasks } from "./taskCreation";

const acme: LinearConnection = {
  viewerId: "u1",
  viewerName: "Sam",
  organizationName: "Acme",
  unassignedTeamIds: [],
  lastSyncAtMs: null,
  lastError: null,
};

test("tasks are created only once the connection is read and Linear is not connected: never while it loads or fails", () => {
  expect([
    createsTasks(AsyncResult.initial()),
    createsTasks(AsyncResult.success(Option.none())),
    createsTasks(AsyncResult.success(Option.some(acme))),
    createsTasks(AsyncResult.failure(Cause.die("read failed"))),
  ]).toEqual([false, true, false, false]);
});
