import { useEffect } from "react";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { BarChart3, CalendarDays, Inbox, Pause, Play, Settings, Sun } from "lucide-react";
import { runningMs } from "@linday/shared";
import { backlogAtom, commandFn, runningTimerAtom } from "@/atoms/data";
import { useContinueOffer } from "@/atoms/continue";
import { useNow } from "@/atoms/clock";
import { linearKeysAtom } from "@/atoms/linear";
import { useToday } from "@/atoms/today";
import { backlogOpenAtom } from "@/atoms/ui";
import { desktop } from "@/lib/desktop";
import { formatMinutes, formatMs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EverhourStatus } from "./EverhourStatus";

const TABS = [
  { to: "/today", label: "Today", icon: Sun, key: "1" },
  { to: "/planning", label: "Week", icon: CalendarDays, key: "2" },
  { to: "/cycles", label: "Review", icon: BarChart3, key: "3" },
] as const;

const NO_KEYS: ReadonlyMap<string, string> = new Map();

const localZone = DateTime.zoneMakeLocal();

/** The clickable parts of the bar: the rest of it drags the desktop window. */
const noDrag = "[-webkit-app-region:no-drag]";

/**
 * The app's navigation: three tabs, the running timer with a pause button
 * (or, for an hour after a pause, the task to continue), the backlog drawer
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
  const runCommand = useAtomSet(commandFn);
  const [backlogOpen, setBacklogOpen] = useAtom(backlogOpenAtom);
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
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatMs(runningMs(running.runningSinceMs, now, localZone))}</span>
          </Link>
        )}
        {running !== null && (
          <button
            onClick={() => runCommand({ _tag: "Pause", taskId: running.taskId })}
            aria-label="Pause timer"
            title="Pause timer"
            className="-ml-1 mr-1 rounded-full border bg-background p-1.5 text-sidebar-foreground/70 hover:border-primary/50 hover:text-foreground"
          >
            <Pause className="size-3" />
          </button>
        )}
        <ContinuePill />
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

/**
 * For an hour after a pause: starts the timer of the task that was stopped.
 * Its own component, so the clock it follows re-renders nothing else.
 */
function ContinuePill() {
  const offer = useContinueOffer();
  const runCommand = useAtomSet(commandFn);
  if (offer === null) return null;
  return (
    <button
      onClick={() => runCommand({ _tag: "Start", taskId: offer.taskId })}
      aria-label={`Continue ${offer.name}`}
      title="Start the timer of the task you paused"
      className="mr-1 flex max-w-72 items-center gap-2 rounded-full border border-dashed bg-background px-3 py-1 text-[12px] hover:border-primary/50"
    >
      <Play className="size-3 shrink-0 text-primary" />
      <span className="truncate">Continue {offer.name}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">
        paused {formatMinutes(Math.floor(Math.max(0, offer.nowMs - offer.pausedAtMs) / 1000))}
      </span>
    </button>
  );
}
