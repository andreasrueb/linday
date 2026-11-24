import { Link, useLocation } from "@tanstack/react-router";
import { BarChart3, CalendarDays, Inbox, Settings, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { backlogAtom } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import { EverhourStatus } from "./EverhourStatus";

export function Sidebar() {
  const today = useToday();
  const location = useLocation();
  const pathname = location.pathname;
  const backlogTasks = AsyncResult.getOrElse(useAtomValue(backlogAtom(today)), () => []);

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

      <nav className="flex flex-col gap-px px-2">
        <SidebarLink
          icon={Sun}
          label="Today"
          to="/today"
          active={pathname === "/today" || pathname.startsWith("/today/")}
        />
        <SidebarLink icon={CalendarDays} label="Plan" to="/planning" active={pathname === "/planning"} />
        <SidebarLink
          icon={Inbox}
          label="Backlog"
          to="/backlog"
          active={pathname === "/backlog"}
          count={backlogTasks.length}
        />
        <SidebarLink icon={BarChart3} label="History" to="/cycles" active={pathname === "/cycles"} />
      </nav>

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
  count = 0,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  to: string;
  active: boolean;
  count?: number;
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
      {count > 0 && (
        <span className="ml-auto text-[11px] font-normal tabular-nums text-sidebar-foreground/40">{count}</span>
      )}
    </Link>
  );
}
