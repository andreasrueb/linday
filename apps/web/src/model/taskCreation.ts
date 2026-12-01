import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { LinearConnection } from "@/integrations/linear/LinearSync";

/**
 * Whether the app offers to create a task: not while Linear is connected, whose
 * issues are the user's tasks (linday never writes to Linear, so a task made
 * here would stay outside it), and not until the connection is read, so a
 * Linear user never sees a create button flash and go.
 *
 * This is a UI rule only: it hides every way to create a task (buttons, C, the
 * palette, a search's "Create"). `decide` does not refuse `CreateTask` in this
 * mode yet; enforcing it as a domain rule is left to later work on the Linear
 * mode. Tasks the integrations create do not pass through here.
 */
export const createsTasks = (connection: AsyncResult.AsyncResult<Option.Option<LinearConnection>, unknown>): boolean =>
  AsyncResult.isSuccess(connection) && Option.isNone(connection.value);
