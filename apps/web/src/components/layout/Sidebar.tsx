import { Link, useLocation } from "@tanstack/react-router";
import {
  LayoutGrid,
  BarChart3,
  Inbox,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { backlogAtom, statsAtom } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import { dayPhase } from "@/lib/time";
import { formatDay } from "@/lib/format";
import { EverhourStatus } from "./EverhourStatus";

export function Sidebar() {
  const today = useToday();
  const { days } = AsyncResult.getOrElse(useAtomValue(statsAtom), () => ({ days: [], running: null }));
  const location = useLocation();
  const pathname = location.pathname;
  const backlogTasks = AsyncResult.getOrElse(useAtomValue(backlogAtom(today)), () => []);

  // Future days with planned tasks
  const futureCycles = days.filter((s) => dayPhase(s.day, today) === "future" && s.plannedTasks > 0);

  return (
    <aside className="flex h-full w-52 flex-col border-r border-sidebar-border bg-sidebar">
      {/* Workspace header */}
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="flex h-5 w-5 items-center justify-center rounded bg-primary text-[10px] font-bold text-primary-foreground">
          L
        </div>
        <span className="text-[13px] font-semibold text-sidebar-foreground">
          Linday
        </span>
      </div>

      {/* Top actions */}
      <div className="flex flex-col gap-px px-2 pb-2">
        <Link
          to="/backlog"
          className={cn(
            "flex items-center gap-2 rounded px-2 py-1 text-[13px]",
            pathname === "/backlog"
              ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
              : "text-sidebar-foreground/60 hover:bg-sidebar-accent/60",
          )}
        >
          <Inbox className="size-[14px]" />
          Backlog
          {backlogTasks.length > 0 && (
            <span className="ml-auto text-[11px] tabular-nums text-sidebar-foreground/40">
              {backlogTasks.length}
            </span>
          )}
        </Link>
      </div>

      {/* Main navigation */}
      <div className="px-2 pt-2">
        <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/40">
          Workspace
        </p>
        <nav className="flex flex-col gap-px">
          <SidebarLink
            icon={LayoutGrid}
            label="Planning"
            to="/planning"
            active={pathname === "/planning"}
          />
          {/* Cycles with sub-items */}
          <div>
            <SidebarLink
              icon={BarChart3}
              label="Cycles"
              to="/cycles"
              active={pathname === "/cycles"}
            />

            <div className="ml-5 flex flex-col gap-px border-l border-sidebar-border pl-2">
              {/* "Current" — always shown, navigates to Today view */}
              <Link
                to="/today"
                className={cn(
                  "rounded px-2 py-0.5 text-left text-[12px] hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  pathname === "/today"
                    ? "text-sidebar-foreground font-medium"
                    : "text-sidebar-foreground/60",
                )}
              >
                Current
              </Link>

              {/* Future cycle dates with assigned items */}
              {futureCycles.map((stat) => (
                <Link
                  key={stat.day}
                  to="/today/$date"
                  params={{ date: stat.day }}
                  className={cn(
                    "rounded px-2 py-0.5 text-left text-[12px] hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                    pathname === `/today/${stat.day}`
                      ? "text-sidebar-foreground font-medium"
                      : "text-sidebar-foreground/60",
                  )}
                >
                  {formatDay(stat.day, today)}
                </Link>
              ))}
            </div>
          </div>
        </nav>
      </div>

      {/* Bottom actions */}
      <div className="mt-auto px-2 pb-3">
        <EverhourStatus />
        <SidebarLink
          icon={Settings}
          label="Settings"
          to="/settings"
          active={pathname === "/settings"}
        />
      </div>
    </aside>
  );
}

function SidebarLink({
  icon: Icon,
  label,
  to,
  active,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  to: string;
  active: boolean;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "flex items-center gap-2 rounded px-2 py-1 text-[13px] font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      <Icon className="size-[14px]" />
      {label}
    </Link>
  );
}
