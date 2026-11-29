import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import { desktop } from "@/lib/desktop";
import { DatabaseLive } from "./DatabaseLive";
import { SecretVault } from "./secrets";
import { EverhourApi, LinearApi, Services } from "./services";

/**
 * The services as the browser app runs them: OPFS database, local time zone,
 * Linear and Everhour over `fetch`, and secrets encrypted with the macOS Keychain when the
 * desktop app runs the page.
 * The time zone stays visible to the screens that work out today's date.
 */
export const AppLayer = Services.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      DatabaseLive,
      SecureRandom.layerWebCrypto,
      DateTime.layerCurrentZoneLocal,
      Reactivity.layer,
      LinearApi.live,
      EverhourApi.live,
      desktop === undefined ? SecretVault.plain : SecretVault.keychain(desktop),
    ),
  ),
);
