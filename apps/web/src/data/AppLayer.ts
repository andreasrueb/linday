import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import { DatabaseLive } from "./DatabaseLive";
import { Services } from "./services";

/**
 * The services as the browser app runs them: OPFS database, local time zone.
 * The time zone stays visible to atoms that work out today's date.
 */
export const AppLayer = Services.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      DatabaseLive,
      SecureRandom.layerWebCrypto,
      DateTime.layerCurrentZoneLocal,
      Reactivity.layer,
    ),
  ),
);
