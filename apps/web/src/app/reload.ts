import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as Effect from "effect/Effect";

/** Reloads the page: after the database failed to open (e.g. in a second tab), or after an import or a reset. */
export const ReloadPage = Command.make("app/ReloadPage", {}, () =>
  Effect.sync(() => window.location.reload()).pipe(Effect.as(Component.noop)),
);
