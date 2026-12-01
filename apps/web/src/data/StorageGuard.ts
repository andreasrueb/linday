import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

/**
 * Set once an import or reset has replaced the data. From then on every
 * command is refused until the app reloads, so work started before the
 * replacement (an open editor, a pending pull) cannot write into the new data.
 */
export class StorageGuard extends Context.Service<StorageGuard, { readonly replaced: Ref.Ref<boolean> }>()(
  "linday/data/StorageGuard",
) {
  static readonly layer = Layer.effect(
    StorageGuard,
    Effect.map(Ref.make(false), (replaced) => ({ replaced })),
  );
}

/**
 * For writes outside `Commands` (the integrations' own tables): run first
 * inside the transaction, so it is checked after any import or reset that got
 * the connection first. Once the data was replaced it interrupts the caller,
 * which writes nothing; a sync loop ends there until the app reloads.
 */
export const interruptIfReplaced = (replaced: Ref.Ref<boolean>): Effect.Effect<void> =>
  Effect.flatMap(Ref.get(replaced), (isReplaced) => (isReplaced ? Effect.interrupt : Effect.void));
