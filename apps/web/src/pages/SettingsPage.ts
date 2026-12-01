import * as Head from "@effect/ui/Head";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Schema from "effect/Schema";
import { cn } from "@/lib/utils";
import { APP_VERSION } from "@/lib/version";
import { BalanceCard } from "../components/BalanceCard";
import { AutomaticBackupsCard } from "../components/AutomaticBackupsCard";
import { DangerZoneCard } from "../components/DangerZoneCard";
import { DataExplorerTable } from "../components/DataExplorerTable";
import { EverhourCard } from "../components/EverhourCard";
import { ExportImportCard } from "../components/ExportImportCard";
import { LinearCard } from "../components/LinearCard";
import { TimeOffCard } from "../components/TimeOffCard";
import { WorkScheduleCard } from "../components/WorkScheduleCard";

const TABS = ["General", "Admin Explorer"] as const;
const Tab = Schema.Literals(TABS);

const SettingsPageMessage = UiSchema.TaggedEnum({ ClickedTab: { tab: Tab } });
export type SettingsPageMessage = typeof SettingsPageMessage.Type;

/**
 * Settings: the tabs General (work schedule, time off, balance, the optional
 * integrations Linear and Everhour under their own heading, and the app's version) and
 * Admin Explorer (data explorer, export and import, danger zone).
 */
export const SettingsPage = Html.component({
  name: "SettingsPage",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({ tab: Tab }),
  message: SettingsPageMessage,
}).make({
  init: () => ({ tab: "General" as const }),
  update: { ClickedTab: ($, { tab }) => $.evolve({ tab }) },
  head: () => [Head.title("Settings")],
  view: (h, { tab }) =>
    h.div.class("flex h-full flex-col").children(
      h.div
        .class("flex items-center border-b px-4 py-2.5")
        .children(h.h1.class("text-[13px] font-semibold text-foreground").children("Settings")),
      h.div.class("flex gap-0 border-b px-4").children(
        TABS.map((option) =>
          h.button
            .key(option)
            .class(
              cn(
                "border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
                tab === option
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              ),
            )
            .on("click", SettingsPageMessage.ClickedTab({ tab: option }))
            .children(option),
        ),
      ),
      h.div.class("flex-1 overflow-y-auto p-6").children(
        tab === "General"
          ? h.div.class("mx-auto flex max-w-3xl flex-col gap-5").children(
              WorkScheduleCard(h, { props: { today: h.props.today } }),
              TimeOffCard(h, { props: { today: h.props.today } }),
              BalanceCard(h, { props: { today: h.props.today } }),
              h.section
                .attr("aria-label", "Integrations")
                .class("mt-3 flex flex-col gap-3")
                .children(
                  h.div.children(
                    h.h2.class("text-[13px] font-semibold text-foreground").children("Integrations"),
                    h.p
                      .class("mt-0.5 text-[12px] text-muted-foreground")
                      .children("Optional. Linday works on its own; connect Linear or Everhour only if you use them."),
                  ),
                  LinearCard(h, { props: {} }),
                  EverhourCard(h, { props: {} }),
                ),
              h.p.class("mt-3 text-[12px] text-muted-foreground").children(`Linday ${APP_VERSION}`),
            )
          : h.div
              .class("mx-auto flex max-w-3xl flex-col gap-5")
              .children(
                DataExplorerTable(h, { props: {} }),
                ExportImportCard(h, { props: { today: h.props.today } }),
                AutomaticBackupsCard(h, {}),
                DangerZoneCard(h, { props: {} }),
              ),
      ),
    ),
});
