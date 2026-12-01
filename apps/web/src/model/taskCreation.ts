import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { LinearConnection } from "@/integrations/linear/LinearSync";

/**
 * Whether the app offers to create a task: not while Linear is connected, whose
 * issues are the user's tasks (linday never writes to Linear, so a task made
 * here would stay outside it), and not until the connection is read, so a
 * Linear user never sees a create button flash and go.
 *
 * It hides every way to create a task (buttons, C, the palette, a search's
 * "Create"). `decide` enforces the same rule: while Linear is connected it
 * refuses the user's `CreateTask` (`TasksFromIntegration`, through
 * `Ownership.newTasks`), so a create that slips past this still writes
 * nothing. Tasks the integrations create do not pass through here.
 */
export const createsTasks = (connection: AsyncResult.AsyncResult<Option.Option<LinearConnection>, unknown>): boolean =>
  AsyncResult.isSuccess(connection) && Option.isNone(connection.value);
