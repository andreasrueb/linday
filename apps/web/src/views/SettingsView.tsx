import { useState } from "react";
import { cn } from "@/lib/utils";
import { DataExplorerTable } from "@/components/settings/DataExplorerTable";
import { ExportImportCard } from "@/components/settings/ExportImportCard";
import { DangerZoneCard } from "@/components/settings/DangerZoneCard";
import { EverhourCard } from "@/components/settings/EverhourCard";
import { LinearCard } from "@/components/settings/LinearCard";
import { WorkScheduleCard } from "@/components/settings/WorkScheduleCard";
import { BalanceCard } from "@/components/settings/BalanceCard";

const TABS = ["General", "Admin Explorer"] as const;
type Tab = (typeof TABS)[number];

export const settingsRoutePath = "/settings";

export function SettingsView() {
  const [activeTab, setActiveTab] = useState<Tab>("General");

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center border-b px-4 py-2.5">
        <h1 className="text-[13px] font-semibold text-foreground">Settings</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-0 border-b px-4">
        {TABS.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={cn(
              "border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
              activeTab === tab
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeTab === "General" && (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            <WorkScheduleCard />
            <BalanceCard />
            <LinearCard />
            <EverhourCard />
          </div>
        )}
        {activeTab === "Admin Explorer" && (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            <DataExplorerTable />
            <ExportImportCard />
            <DangerZoneCard />
          </div>
        )}
      </div>
    </div>
  );
}
