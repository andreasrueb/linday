import * as Command from "@effect/ui/Command";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type DesktopBridge, desktop } from "@/lib/desktop";

/** What the desktop app tells the window about its own update. */
export class AppUpdates extends Context.Service<
  AppUpdates,
  Pick<DesktopBridge, "updateStatus" | "onUpdateReady" | "restartToUpdate">
>()("desktop/AppUpdates") {
  /** The window's bridge; only built where it exists (`desktop !== undefined`). */
  static readonly layer = Layer.effect(
    AppUpdates,
    Effect.suspend(() => (desktop === undefined ? Effect.die("no desktop bridge") : Effect.succeed(desktop))),
  );
}

/** The restart for an update could not be started. */
export class RestartFailed extends Schema.TaggedError<RestartFailed>()("RestartFailed", { message: Schema.String }) {}

/**
 * The version of each update downloaded while the window runs, starting with
 * one downloaded before it opened (or before a reload).
 */
export const readyUpdates = Stream.callback<string, never, AppUpdates>((queue) =>
  Effect.gen(function* () {
    const updates = yield* AppUpdates;
    const unsubscribe = updates.onUpdateReady(({ version }) => Queue.offerUnsafe(queue, version));
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
    const ready = yield* Effect.promise(() => updates.updateStatus().catch(() => null));
    if (ready !== null) Queue.offerUnsafe(queue, ready.version);
  }),
);

/** Quits through the app's normal quit, installs the downloaded update and starts the app again. */
export class RestartToUpdate extends Command.Service<RestartToUpdate>()("desktop/RestartToUpdate", {
  error: RestartFailed,
}) {
  static readonly layer = this.toLayer(
    AppUpdates.useSync(
      (updates) => () =>
        Effect.tryPromise({
          try: () => updates.restartToUpdate(),
          catch: () => new RestartFailed({ message: "Linday could not restart. Quit it to install the update." }),
        }),
    ),
  );
}
