import { useEffect } from "react";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { BarChart3, CalendarDays, Inbox, Search, Settings, Sun } from "lucide-react";
import { backlogAtom, runningTimerAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { linearKeysAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import { backlogOpenAtom, paletteAtom } from "@/atoms/ui";
import { desktop } from "@/lib/desktop";
import { formatMs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EverhourStatus } from "./EverhourStatus";

const TABS = [
  { to: "/today", label: "Today", icon: Sun, key: "1" },
  { to: "/planning", label: "Week", icon: CalendarDays, key: "2" },
  { to: "/cycles", label: "Review", icon: BarChart3, key: "3" },
] as const;

const NO_KEYS: ReadonlyMap<string, string> = new Map();

/** The clickable parts of the bar: the rest of it drags the desktop window. */
const noDrag = "[-webkit-app-region:no-drag]";

/**
 * The app's navigation: three tabs, the running timer, the backlog drawer
 * toggle and settings. In the desktop app it is the window's title bar.
 */
export function TopBar() {
  const today = useToday();
  const navigate = useNavigate();
  const pathname = useLocation().pathname;
  const backlogCount = AsyncResult.getOrElse(useAtomValue(backlogAtom(today)), () => []).length;
  const running = AsyncResult.getOrElse(useAtomValue(runningTimerAtom), () => null);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const now = useNow(running !== null);
  const [backlogOpen, setBacklogOpen] = useAtom(backlogOpenAtom);
  const setPalette = useAtomSet(paletteAtom);
  const onBacklogPage = pathname === "/backlog";

  // ⌘1-3 switch tabs, ⌘B toggles the backlog drawer.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.metaKey || event.shiftKey || event.altKey || event.ctrlKey) return;
      const tab = TABS.find((t) => t.key === event.key);
      if (tab) {
        event.preventDefault();
        navigate({ to: tab.to });
      } else if (event.key === "b") {
        event.preventDefault();
        setBacklogOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, setBacklogOpen]);

  return (
    <header
      className={cn(
        "flex h-11 shrink-0 items-center gap-2 border-b bg-sidebar pr-2 [-webkit-app-region:drag]",
        // Room for the window buttons of the desktop app.
        desktop ? "pl-20" : "pl-2",
      )}
    >
      <nav className={cn("flex items-center gap-0.5 rounded-lg bg-sidebar-accent p-0.5", noDrag)}>
        {TABS.map(({ to, label, icon: Icon, key }) => {
          const active = pathname === to || pathname.startsWith(`${to}/`);
          return (
            <Link
              key={to}
              to={to}
              title={`⌘${key}`}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1 text-[13px] font-medium",
                active
                  ? "bg-background text-foreground shadow-sm"
                  : "text-sidebar-foreground/60 hover:text-sidebar-foreground",
              )}
            >
              <Icon className="size-[14px]" />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className={cn("ml-auto flex items-center gap-1", noDrag)}>
        <button
          onClick={() => setPalette("search")}
          aria-label="Search or run a command"
          className="mr-1 flex h-[26px] items-center gap-1.5 rounded-md border bg-background pl-2 pr-1.5 text-[12px] text-muted-foreground hover:border-primary/50"
        >
          <Search className="size-[13px]" />
          Search
          <kbd className="rounded border bg-muted px-1 font-sans text-[11px]">⌘K</kbd>
        </button>
        <EverhourStatus />
        {running !== null && (
          <Link
            to="/todo/$id"
            params={{ id: running.taskId }}
            aria-label={`Running timer: ${running.title}`}
            className="mr-1 flex max-w-72 items-center gap-2 rounded-full border bg-background px-3 py-1 text-[12px] hover:border-primary/50"
          >
            <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
            <span className="truncate">{keys.get(running.taskId) ?? running.title}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatMs(now - running.runningSinceMs)}</span>
          </Link>
        )}
        <button
          onClick={() => setBacklogOpen((open) => !open)}
          aria-pressed={backlogOpen && !onBacklogPage}
          disabled={onBacklogPage}
          title="⌘B"
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium disabled:opacity-40",
            backlogOpen && !onBacklogPage
              ? "bg-primary/15 text-foreground"
              : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          )}
        >
          <Inbox className="size-[14px]" />
          Backlog
          {backlogCount > 0 && (
            <span className="text-[11px] font-normal tabular-nums text-sidebar-foreground/50">{backlogCount}</span>
          )}
        </button>
        <Link
          to="/settings"
          aria-label="Settings"
          className={cn(
            "rounded-md p-1.5",
            pathname === "/settings"
              ? "bg-sidebar-accent text-foreground"
              : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          )}
        >
          <Settings className="size-[15px]" />
        </Link>
      </div>
    </header>
  );
}
