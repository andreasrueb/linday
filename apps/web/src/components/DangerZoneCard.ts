import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Schema from "effect/Schema";
import { ResetAllData } from "../io/admin";
import { ReloadPage } from "../app/reload";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Check } from "../ui/icons";
import { Input } from "../ui/Input";

/** What has to be typed before everything is deleted. */
const CONFIRM_TEXT = "DELETE ALL DATA";

const DangerZoneCardMessage = UiSchema.TaggedEnum({
  ClickedReset: {},
  TypedConfirm: { text: Schema.String },
  ClickedConfirm: {},
  ClickedCancel: {},
  SucceededReset: {},
  ClickedReload: {},
});
export type DangerZoneCardMessage = typeof DangerZoneCardMessage.Type;

const Step = Schema.Literals(["idle", "confirming", "resetting", "done"]);

const DangerZoneCardDef = Html.component({
  name: "DangerZoneCard",
  props: Schema.Struct({}),
  model: Schema.Struct({ step: Step, confirmText: Schema.String }),
  message: DangerZoneCardMessage,
  restore: (model) => (model.step === "resetting" ? { step: "idle" as const, confirmText: "" } : model),
});

/**
 * Deletes all data once DELETE ALL DATA is typed. The reset cannot fail with a
 * reason, so the card has no error step: a defect is the app's failure, not
 * the card's.
 */
const DangerZoneCardNoDeps = DangerZoneCardDef.make({
  init: () => ({ step: "idle" as const, confirmText: "" }),
  update: {
    ClickedReset: ($) => $.set({ step: "confirming", confirmText: "" }),
    TypedConfirm: ($, { text }) => $.evolve({ confirmText: text }),
    ClickedConfirm: ($) =>
      $.model.step !== "confirming" || $.model.confirmText !== CONFIRM_TEXT
        ? $.model
        : $.evolve({ step: "resetting" }).run(
            ResetAllData.make().pipe(Command.map(() => DangerZoneCardMessage.SucceededReset())),
          ),
    ClickedCancel: ($) => $.set({ step: "idle", confirmText: "" }),
    SucceededReset: ($) => $.evolve({ step: "done" }),
    ClickedReload: ($) => $.run(ReloadPage.make()),
  },
  view: (h, { step, confirmText }) =>
    h.div.class("rounded-lg border border-destructive/30 bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-destructive").children("Danger Zone"),
      h.p
        .class("mt-1 text-[12px] text-muted-foreground")
        .children("Irreversible actions. Export your data first if you want a backup."),
      h.div.class("mt-3").children(
        step === "idle" &&
          Button(h, { variant: "destructive", size: "sm", className: "text-[12px]" })
            .on("click", DangerZoneCardMessage.ClickedReset())
            .children("Reset All Data"),
        step === "confirming" &&
          h.div.class("rounded border border-destructive/30 bg-destructive/5 p-3").children(
            h.p
              .class("text-[12px] font-medium text-destructive")
              .children(`This will permanently delete ALL data. Type ${CONFIRM_TEXT} to confirm.`),
            h.div.class("mt-2 flex gap-2").children(
              Input(h, { className: "h-8 max-w-[240px] text-[12px]" })
                .attr("placeholder", `Type ${CONFIRM_TEXT}`)
                .value(confirmText)
                .on("input", ({ value }) => DangerZoneCardMessage.TypedConfirm({ text: value })),
              Button(h, { variant: "destructive", size: "sm", className: "text-[12px]" })
                .disabled(confirmText !== CONFIRM_TEXT)
                .on("click", DangerZoneCardMessage.ClickedConfirm())
                .children("Confirm Reset"),
              Button(h, { variant: "ghost", size: "sm", className: "text-[12px]" })
                .on("click", DangerZoneCardMessage.ClickedCancel())
                .children("Cancel"),
            ),
          ),
        step === "resetting" && h.p.class("text-[12px] text-muted-foreground").children("Resetting..."),
        step === "done" &&
          h.div
            .class("flex flex-col gap-2")
            .children(
              h.div
                .class("flex items-center gap-1.5 text-[12px] font-medium text-green-600")
                .children(Icon(h, Check, "size-3.5"), "All data has been deleted."),
              Button(h, { variant: "outline", size: "sm", className: "w-fit text-[12px]" })
                .on("click", DangerZoneCardMessage.ClickedReload())
                .children("Reload"),
            ),
      ),
    ),
});

export const DangerZoneCard = DangerZoneCardNoDeps.pipe(Component.provide(ResetAllData.layer));
