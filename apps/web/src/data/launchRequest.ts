import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SkipCopyBeforeUpdate } from "./openDatabase";

/** Where the request waits for the next launch: the page's session storage, which a reload keeps. */
export type LaunchStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The page's session storage, or `undefined` where there is none or it may not be used. */
export const pageSessionStorage = (): LaunchStorage | undefined => {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
};

const UPDATE_WITHOUT_COPY = "linday.updateWithoutCopy";

/**
 * Asks the next launch, the reload that follows, to update the data without
 * the copy before it. Throws when the storage refuses.
 */
export const requestUpdateWithoutCopy = (storage: LaunchStorage): void => storage.setItem(UPDATE_WITHOUT_COPY, "1");

/**
 * `SkipCopyBeforeUpdate` for this launch: on only when it was requested, and
 * the request is removed as it is read, so it holds for this one launch.
 * Nothing else is stored: the next update saves a copy again.
 */
export const skipCopyFromRequest = (storage: LaunchStorage | undefined) =>
  Layer.effect(
    SkipCopyBeforeUpdate,
    Effect.sync(() => {
      if (storage === undefined) return false;
      try {
        const requested = storage.getItem(UPDATE_WITHOUT_COPY) === "1";
        storage.removeItem(UPDATE_WITHOUT_COPY);
        return requested;
      } catch {
        return false;
      }
    }),
  );
