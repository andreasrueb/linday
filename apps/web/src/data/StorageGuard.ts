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
  static readonly layer = Layer.effect(StorageGuard, Effect.map(Ref.make(false), (replaced) => ({ replaced })));
}
