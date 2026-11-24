import type { ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import { useRouterState } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import { startupAtom } from "@/atoms/data";
import { backlogOpenAtom } from "@/atoms/ui";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { desktop } from "@/lib/desktop";
import { DesktopSync } from "./DesktopSync";
import { EverhourAutoSync } from "./EverhourAutoSync";
import { LinearAutoSync } from "./LinearAutoSync";
import { RunningTimerBanner } from "./RunningTimerBanner";
import { BacklogDrawer } from "./BacklogDrawer";
import { BoardDnd } from "./BoardDnd";
import { TopBar } from "./TopBar";

interface AppLayoutProps {
  children: ReactNode;
}

/**
 * Opens the database, stops a timer left running at midnight and carries
 * unfinished tasks to today before showing the app. When the day changes, it
 * does that again and remounts the app for the new day.
 */
export function AppLayout({ children }: AppLayoutProps) {
  const startup = useAtomValue(startupAtom);
  const backlogOpen = useAtomValue(backlogOpenAtom);
  // The backlog list shows the same tasks, so the drawer stays closed beside it. Read from the
  // matched route, as the outlet is, so the two never show a task twice.
  const onBacklogPage = useRouterState({ select: (state) => state.matches.at(-1)?.routeId === "/backlog" });

  return AsyncResult.match(startup, {
    onInitial: () => null,
    onFailure: ({ cause }) => (
      <div className="flex h-screen flex-col items-center justify-center gap-3 text-[13px]">
        <p className="font-medium">Your data could not be loaded.</p>
        <p className="max-w-md text-center text-muted-foreground">
          Linday may already be open in another tab. ({Cause.pretty(cause).split("\n")[0]})
        </p>
        <Button size="sm" onClick={() => window.location.reload()}>
          Retry
        </Button>
      </div>
    ),
    onSuccess: ({ value: day }) => (
      <div key={day} className="flex h-screen flex-col">
        {desktop && <DesktopSync bridge={desktop} />}
        {desktop && <EverhourAutoSync />}
        <LinearAutoSync />
        <TopBar />
        <RunningTimerBanner />
        <BoardDnd>
          <div className="flex min-h-0 flex-1">
            <main className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
            {backlogOpen && !onBacklogPage && <BacklogDrawer />}
          </div>
        </BoardDnd>
        <CommandPalette />
      </div>
    ),
  });
}
