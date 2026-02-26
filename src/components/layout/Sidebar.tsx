import { LayoutGrid, CalendarDays, BarChart3 } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { id: "planning", label: "Planning", icon: LayoutGrid },
  { id: "today", label: "Today", icon: CalendarDays },
  { id: "cycles", label: "Cycles", icon: BarChart3 },
] as const;

interface SidebarProps {
  activeView: string;
  onNavigate: (view: string) => void;
}

export function Sidebar({ activeView, onNavigate }: SidebarProps) {
  return (
    <aside className="flex h-full w-56 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="px-4 py-5">
        <span className="text-lg font-semibold text-sidebar-foreground">
          linday
        </span>
      </div>

      <nav className="flex flex-col gap-0.5 px-2">
        {navItems.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => onNavigate(id)}
            className={cn(
              "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium transition-colors",
              activeView === id
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </nav>
    </aside>
  );
}
