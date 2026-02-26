import { isFuture, parseISO } from "date-fns";
import {
  LayoutGrid,
  BarChart3,
  Search,
  Inbox,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useCycleStats } from "@/hooks/useCycleStats";
import { formatCycleDate } from "@/lib/format";

interface SidebarProps {
  activeView: string;
  onNavigate: (view: string) => void;
}

export function Sidebar({ activeView, onNavigate }: SidebarProps) {
  const { stats } = useCycleStats();

  // Future cycles that have assigned todos
  const futureCycles = stats
    .filter((s) => isFuture(parseISO(s.cycleId)))
    .sort((a, b) => a.cycleId.localeCompare(b.cycleId));

  return (
    <aside className="flex h-full w-52 flex-col border-r border-sidebar-border bg-sidebar">
      {/* Workspace header */}
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="flex h-5 w-5 items-center justify-center rounded bg-primary text-[10px] font-bold text-primary-foreground">
          L
        </div>
        <span className="text-[13px] font-semibold text-sidebar-foreground">
          linday
        </span>
      </div>

      {/* Top actions */}
      <div className="flex flex-col gap-px px-2 pb-2">
        <button
          className="flex items-center gap-2 rounded px-2 py-1 text-[13px] text-sidebar-foreground/60 hover:bg-sidebar-accent/60"
        >
          <Search className="size-[14px]" />
          Search
        </button>
        <button
          className="flex items-center gap-2 rounded px-2 py-1 text-[13px] text-sidebar-foreground/60 hover:bg-sidebar-accent/60"
        >
          <Inbox className="size-[14px]" />
          Inbox
        </button>
      </div>

      {/* Main navigation */}
      <div className="px-2 pt-2">
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/40">
          Workspace
        </p>
        <nav className="flex flex-col gap-px">
          <SidebarItem
            icon={LayoutGrid}
            label="Issues"
            active={activeView === "planning"}
            onClick={() => onNavigate("planning")}
          />
          {/* Cycles with sub-items */}
          <div>
            <SidebarItem
              icon={BarChart3}
              label="Cycles"
              active={activeView === "cycles"}
              onClick={() => onNavigate("cycles")}
            />

            <div className="ml-5 flex flex-col gap-px border-l border-sidebar-border pl-2">
              {/* "Current" — always shown, navigates to Today view */}
              <button
                onClick={() => onNavigate("today")}
                className={cn(
                  "rounded px-2 py-0.5 text-left text-[12px] hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  activeView === "today"
                    ? "text-sidebar-foreground font-medium"
                    : "text-sidebar-foreground/60",
                )}
              >
                Current
              </button>

              {/* Future cycle dates with assigned todos */}
              {futureCycles.map((stat) => (
                <button
                  key={stat.cycleId}
                  onClick={() => onNavigate(`today:${stat.cycleId}`)}
                  className="rounded px-2 py-0.5 text-left text-[12px] text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                >
                  {formatCycleDate(stat.cycleId)}
                </button>
              ))}
            </div>
          </div>
        </nav>
      </div>
    </aside>
  );
}

function SidebarItem({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded px-2 py-1 text-[13px] font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      <Icon className="size-[14px]" />
      {label}
    </button>
  );
}
