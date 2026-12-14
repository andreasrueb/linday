import { mayCheck, restartRequest, type UpdateState } from "./updates";

/** One check at a time, including the native verification after the ZIP transfer. */
export function updateSession(options: {
  readonly latest: () => Promise<string | null>;
  readonly download: () => Promise<unknown>;
  readonly install: () => void;
  readonly onReady: (version: string) => void;
}) {
  let state: UpdateState = { _tag: "Idle" };
  let restarting = false;

  const failed = () => {
    if (state._tag === "Checking" || state._tag === "Downloading") state = { _tag: "Failed" };
  };

  return {
    state: () => state,
    failed,
    async check() {
      if (!mayCheck(state)) return;
      state = { _tag: "Checking" };
      try {
        const version = await options.latest();
        if (version === null) {
          state = { _tag: "Idle" };
          return;
        }
        state = { _tag: "Downloading", version };
        // The promise can resolve before Squirrel.Mac verifies the app's signature.
        await options.download();
      } catch {
        failed();
      }
    },
    verified() {
      if (state._tag !== "Downloading") return;
      state = { _tag: "Ready", version: state.version };
      options.onReady(state.version);
    },
    restart() {
      if (restarting || restartRequest(state) !== "install") return;
      restarting = true;
      try {
        options.install();
      } catch (error) {
        restarting = false;
        throw error;
      }
    },
  };
}
