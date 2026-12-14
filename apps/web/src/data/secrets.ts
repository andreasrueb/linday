import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { DesktopBridge } from "@/lib/desktop";

/**
 * How a secret sits in `integration_secrets`. `plain`: as typed. A browser has
 * no store that a script on the page could not read too, so there the key's
 * own limits (read-only, few teams) protect it. `keychain`: encrypted by the
 * desktop app with a key held in the macOS Keychain, so a copy of the database
 * files does not reveal it.
 */
const SecretScheme = Schema.Literals(["plain", "keychain"]);
export type SecretScheme = typeof SecretScheme.Type;

/** A secret as stored: its scheme and the stored text. */
export const SealedSecret = Schema.Struct({ scheme: SecretScheme, value: Schema.String });
export type SealedSecret = typeof SealedSecret.Type;

/** A secret could not be encrypted or read back, for example because Keychain access was denied. */
export class SecretUnavailable extends Schema.TaggedError<SecretUnavailable>()("SecretUnavailable", {
  message: Schema.String,
}) {}

/** Turns secrets into what is stored, and back. */
export class SecretVault extends Context.Service<
  SecretVault,
  {
    seal(secret: Redacted.Redacted<string>): Effect.Effect<SealedSecret, SecretUnavailable>;
    open(sealed: SealedSecret): Effect.Effect<Redacted.Redacted<string>, SecretUnavailable>;
  }
>()("linday/data/SecretVault") {
  /** The browser: stores secrets as typed. */
  static readonly plain = Layer.succeed(
    SecretVault,
    SecretVault.of({
      seal: Effect.fn("SecretVault.seal")(function* (secret: Redacted.Redacted<string>) {
        return { scheme: "plain" as const, value: Redacted.value(secret) };
      }),
      open: Effect.fn("SecretVault.open")(function* (sealed: SealedSecret) {
        if (sealed.scheme !== "plain") {
          return yield* new SecretUnavailable({ message: "This key was saved by the desktop app. Connect again." });
        }
        return Redacted.make(sealed.value);
      }),
    }),
  );

  /** The desktop app: encrypts through the main process (Electron `safeStorage`). */
  static readonly keychain = (bridge: Pick<DesktopBridge, "encryptSecret" | "decryptSecret">) =>
    Layer.succeed(
      SecretVault,
      SecretVault.of({
        seal: Effect.fn("SecretVault.seal")(function* (secret: Redacted.Redacted<string>) {
          const value = yield* Effect.tryPromise({
            try: () => bridge.encryptSecret(Redacted.value(secret)),
            catch: () => new SecretUnavailable({ message: "Could not save the key in the macOS Keychain." }),
          });
          return { scheme: "keychain" as const, value };
        }),
        open: Effect.fn("SecretVault.open")(function* (sealed: SealedSecret) {
          if (sealed.scheme === "plain") return Redacted.make(sealed.value);
          const secret = yield* Effect.tryPromise({
            try: () => bridge.decryptSecret(sealed.value),
            // E.g. Keychain access denied to a newly signed app: the key is entered again, nothing else is lost.
            catch: () =>
              new SecretUnavailable({
                message: "Could not read the key from the macOS Keychain. Disconnect and connect again.",
              }),
          });
          return Redacted.make(secret);
        }),
      }),
    );
}

/** Only bound the wait for the platform. A timeout must never interrupt a database commit. */
export const sealForConnection = Effect.fn("SecretVault.sealForConnection")(function* (
  vault: SecretVault["Service"],
  key: Redacted.Redacted<string>,
) {
  return yield* Effect.timeoutOrElse(vault.seal(key), {
    duration: "30 seconds",
    orElse: () =>
      Effect.fail(
        new SecretUnavailable({
          message: "Keychain access timed out. Check for a macOS password prompt and try again.",
        }),
      ),
  });
});
