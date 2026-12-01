import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import { desktop } from "@/lib/desktop";
import { AutomaticBackups } from "./backups";
import { DatabaseLive } from "./DatabaseLive";
import { pageSessionStorage, skipCopyFromRequest } from "./launchRequest";
import { SecretVault } from "./secrets";
import { EverhourApi, LinearApi, Services } from "./services";

/**
 * The services as the browser app runs them: OPFS database, local time zone,
 * Linear and Everhour over `fetch`, and secrets encrypted with the macOS Keychain when the
 * desktop app runs the page.
 * The time zone stays visible to the screens that work out today's date; it is
 * the system's zone at launch, and the app reloads when that changes
 * (`app/zone.ts`). Automatic backups are written by the desktop app only.
 * An update without the copy before it runs only when this launch was asked to.
 */
const Platform = Layer.mergeAll(
  DateTime.layerCurrentZoneLocal,
  skipCopyFromRequest(pageSessionStorage()),
  desktop === undefined ? AutomaticBackups.none : AutomaticBackups.desktop(desktop),
);

export const AppLayer = Services.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      DatabaseLive.pipe(Layer.provideMerge(Platform)),
      SecureRandom.layerWebCrypto,
      Reactivity.layer,
      LinearApi.live,
      EverhourApi.live,
      desktop === undefined ? SecretVault.plain : SecretVault.keychain(desktop),
    ),
  ),
);
