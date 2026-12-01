import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { ConnectEverhour } from "../io/everhour";
import { ConnectLinear } from "../io/linear";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

/** The message of a `LinearError` or `SecretUnavailable`, or `fallback` for any other error. */
export const linearMessage = (error: unknown, fallback: string): string =>
  Option.getOrElse(
    Option.map(
      Schema.decodeUnknownOption(
        Schema.Struct({ _tag: Schema.Literals(["LinearError", "SecretUnavailable"]), message: Schema.String }),
      )(error),
      (decoded) => decoded.message,
    ),
    () => fallback,
  );

const ConnectStep = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Connecting", {}),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
  // The key is another Everhour account's: what starting clean discards, to confirm first.
  Schema.TaggedStruct("ConfirmStartClean", { message: Schema.String }),
]);

export const ApiKeyFormMessage = UiSchema.TaggedEnum({
  UpdatedKey: { value: Schema.String },
  Submitted: {},
  SucceededConnect: {},
  FailedConnect: { message: Schema.String },
  FoundOtherAccount: { message: Schema.String },
  ConfirmedStartClean: {},
  CancelledStartClean: {},
});
export type ApiKeyFormMessage = typeof ApiKeyFormMessage.Type;

const ApiKeyFormDef = Html.component({
  name: "ApiKeyForm",
  props: Schema.Struct({
    /** Where the key connects to: checked there before it is stored. */
    service: Schema.Literals(["linear", "everhour"]),
    label: Schema.String,
    placeholder: Schema.optional(Schema.String),
    submitLabel: Schema.String,
    /** Where to find the key, and what it may do. */
    hint: Schema.String,
  }),
  // The key is the user's secret: redacted, so the message log and the stored state hide it.
  model: Schema.Struct({ apiKey: Schema.Redacted(Schema.String), step: ConnectStep }),
  message: ApiKeyFormMessage,
  restore: (model) => ({ ...model, step: model.step._tag === "Connecting" ? { _tag: "Idle" as const } : model.step }),
});

const connect = (service: "linear" | "everhour", apiKey: Redacted.Redacted<string>, startClean = false) =>
  service === "linear"
    ? ConnectLinear.make({ apiKey }).pipe(
        Command.match({
          onSuccess: () => ApiKeyFormMessage.SucceededConnect(),
          onFailure: (error) =>
            ApiKeyFormMessage.FailedConnect({ message: linearMessage(error, "Could not connect to Linear.") }),
        }),
      )
    : ConnectEverhour.make({ apiKey, startClean }).pipe(
        Command.match({
          onSuccess: () => ApiKeyFormMessage.SucceededConnect(),
          // Every failure (Everhour, the Keychain, the browser build) says what went wrong.
          onFailure: (error) =>
            error._tag === "EverhourOtherAccount"
              ? ApiKeyFormMessage.FoundOtherAccount({ message: error.message })
              : ApiKeyFormMessage.FailedConnect({ message: error.message }),
        }),
      );

/** An integration's connect form: a key, checked with the service and then stored. */
export const ApiKeyFormNoDeps = ApiKeyFormDef.make({
  init: () => ({ apiKey: Redacted.make(""), step: { _tag: "Idle" as const } }),
  update: {
    UpdatedKey: ($, { value }) => $.evolve({ apiKey: Redacted.make(value) }),
    Submitted: ($) =>
      Redacted.value($.model.apiKey).trim() === "" || $.model.step._tag === "Connecting"
        ? $.model
        : $.evolve({ step: { _tag: "Connecting" } }).run(connect($.props.service, $.model.apiKey)),
    SucceededConnect: ($) => $.set({ apiKey: Redacted.make(""), step: { _tag: "Idle" } }),
    FailedConnect: ($, { message }) => $.evolve({ step: { _tag: "Failed", message } }),
    FoundOtherAccount: ($, { message }) => $.evolve({ step: { _tag: "ConfirmStartClean", message } }),
    ConfirmedStartClean: ($) =>
      $.model.step._tag === "ConfirmStartClean"
        ? $.evolve({ step: { _tag: "Connecting" } }).run(connect($.props.service, $.model.apiKey, true))
        : $.model,
    CancelledStartClean: ($) => $.evolve({ step: { _tag: "Idle" } }),
  },
  view: (h, { apiKey, step }) => {
    const { service, label, placeholder, submitLabel, hint } = h.props;
    const key = Redacted.value(apiKey);
    const id = `${service}-api-key`;
    return h.form
      .class("mt-3 flex flex-col gap-2")
      .on("submit", ApiKeyFormMessage.Submitted())
      .children(
        h.label.attr("for", id).class("text-[12px] font-medium text-foreground").children(label),
        h.div.class("flex gap-2").children(
          Input(h, { className: "h-8 text-[12px]" })
            .attrs({ id, type: "password", autocomplete: "off", ...(placeholder === undefined ? {} : { placeholder }) })
            .value(key)
            .on("input", ({ value }) => ApiKeyFormMessage.UpdatedKey({ value })),
          Button(h, { size: "sm", className: "text-[12px]" })
            .attr("type", "submit")
            .disabled(key.trim() === "" || step._tag === "Connecting")
            .children(step._tag === "Connecting" ? "Connecting..." : submitLabel),
        ),
        h.p.class("text-[11px] text-muted-foreground").children(hint),
        step._tag === "Failed" && h.p.attr("role", "alert").class("text-[12px] text-destructive").children(step.message),
        step._tag === "ConfirmStartClean" &&
          h.div
            .attr("role", "alert")
            .class("flex flex-col gap-2 rounded-md border p-3 text-[12px]")
            .children(
              h.p.class("text-foreground").children(step.message),
              h.div
                .class("flex gap-1.5")
                .children(
                  Button(h, { size: "sm", className: "h-7 text-[12px]" })
                    .attr("type", "button")
                    .on("click", ApiKeyFormMessage.ConfirmedStartClean())
                    .children("Start clean and connect"),
                  Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px]" })
                    .attr("type", "button")
                    .on("click", ApiKeyFormMessage.CancelledStartClean())
                    .children("Cancel"),
                ),
            ),
      );
  },
});

export const ApiKeyForm = ApiKeyFormNoDeps.pipe(Component.provide([ConnectLinear.layer, ConnectEverhour.layer]));
