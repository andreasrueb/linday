import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ImportResult, Snapshot } from "@/data/Admin";

/**
 * The steps of restoring a backup in Settings: choose a file, preview what
 * would change (a dry run), type REPLACE, import. `importUpdate` is pure; the
 * card runs the reads and writes and reports how they went as events.
 */
export const ImportStep = Schema.Union([
  Schema.Struct({ step: Schema.Literal("idle") }),
  Schema.Struct({ step: Schema.Literal("file_selected"), fileName: Schema.String, snapshot: Snapshot }),
  Schema.Struct({ step: Schema.Literal("validation_errors"), errors: Schema.Array(Schema.String) }),
  Schema.Struct({ step: Schema.Literal("previewing"), result: ImportResult, snapshot: Snapshot }),
  Schema.Struct({
    step: Schema.Literal("confirming"),
    result: ImportResult,
    snapshot: Snapshot,
    confirmText: Schema.String,
  }),
  Schema.Struct({ step: Schema.Literal("importing") }),
  Schema.Struct({ step: Schema.Literal("done"), result: ImportResult }),
  Schema.Struct({ step: Schema.Literal("error"), message: Schema.String }),
]);
export type ImportStep = typeof ImportStep.Type;

/** What was running when something failed: reading the file, the preview, or the import. */
const ImportStage = Schema.Literals(["read", "preview", "import"]);
export type ImportStage = typeof ImportStage.Type;

/** A failed stage, as `importFailure` reports it. */
export const ImportFailure = Schema.Union([
  /** The backup breaks the format or a rule, with every problem found. */
  Schema.TaggedStruct("Invalid", { during: ImportStage, issues: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Failed", { during: ImportStage, message: Schema.String }),
]);
export type ImportFailure = typeof ImportFailure.Type;

export type ImportEvent =
  | { readonly _tag: "FileRead"; readonly fileName: string; readonly snapshot: Snapshot }
  | { readonly _tag: "Previewed"; readonly result: ImportResult }
  | { readonly _tag: "ConfirmStarted" }
  | { readonly _tag: "ConfirmTyped"; readonly text: string }
  | { readonly _tag: "Applied" }
  | { readonly _tag: "Imported"; readonly result: ImportResult }
  | ImportFailure
  | { readonly _tag: "Reset" };

export const IMPORT_IDLE: ImportStep = { step: "idle" };

/** The step each stage runs in: a failure that arrives in any other step is late and dropped. */
const STAGE_STEP: Record<ImportStage, ImportStep["step"]> = {
  read: "idle",
  preview: "file_selected",
  import: "importing",
};

const FALLBACK: Record<ImportStage, string> = {
  read: "Failed to read file",
  preview: "Preview failed",
  import: "Import failed",
};

/** The word to type before an import replaces everything. */
export const CONFIRM_WORD = "REPLACE";

/** Whether Confirm may start the import. */
export const canApply = (state: ImportStep): boolean => state.step === "confirming" && state.confirmText === CONFIRM_WORD;

/**
 * The next step. An event that does not fit the step is dropped, so a read
 * that finishes after Cancel does not bring the import back.
 */
export const importUpdate = (state: ImportStep, event: ImportEvent): ImportStep => {
  switch (event._tag) {
    case "FileRead":
      return state.step === "idle" ? { step: "file_selected", fileName: event.fileName, snapshot: event.snapshot } : state;
    case "Previewed":
      return state.step === "file_selected" ? { step: "previewing", result: event.result, snapshot: state.snapshot } : state;
    case "ConfirmStarted":
      return state.step === "previewing"
        ? { step: "confirming", result: state.result, snapshot: state.snapshot, confirmText: "" }
        : state;
    case "ConfirmTyped":
      return state.step === "confirming" ? { ...state, confirmText: event.text } : state;
    case "Applied":
      return canApply(state) ? { step: "importing" } : state;
    case "Imported":
      return state.step === "importing" ? { step: "done", result: event.result } : state;
    case "Invalid":
      return state.step === STAGE_STEP[event.during] ? { step: "validation_errors", errors: event.issues } : state;
    case "Failed":
      return state.step === STAGE_STEP[event.during] ? { step: "error", message: event.message } : state;
    case "Reset":
      return IMPORT_IDLE;
  }
};

/** The problems listed by a `SnapshotInvalid` error, or `undefined` for any other error. */
const snapshotIssues = (error: unknown): ReadonlyArray<string> | undefined =>
  Option.getOrUndefined(
    Option.map(
      Schema.decodeUnknownOption(Schema.TaggedStruct("SnapshotInvalid", { issues: Schema.Array(Schema.String) }))(error),
      (invalid) => invalid.issues,
    ),
  );

/** A rejected promise's message, falling back to `fallback`. */
export const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * The event for a failure `during` a stage: every problem of an invalid backup
 * found while reading or previewing, else the error's message.
 */
export const importFailure = (error: unknown, during: ImportStage): ImportFailure => {
  const issues = during === "import" ? undefined : snapshotIssues(error);
  return issues === undefined
    ? { _tag: "Failed", during, message: errorMessage(error, FALLBACK[during]) }
    : { _tag: "Invalid", during, issues };
};
