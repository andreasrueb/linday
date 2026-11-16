import type { ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import { startupAtom } from "@/atoms/data";
import { desktop } from "@/lib/desktop";
import { DesktopSync } from "./DesktopSync";
import { EverhourAutoSync } from "./EverhourAutoSync";
import { LinearAutoSync } from "./LinearAutoSync";
import { RunningTimerBanner } from "./RunningTimerBanner";
import { Sidebar } from "./Sidebar";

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
      <div key={day} className="flex h-screen">
        {desktop && <DesktopSync bridge={desktop} />}
        {desktop && <EverhourAutoSync />}
        <LinearAutoSync />
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <RunningTimerBanner />
          <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
        </div>
      </div>
    ),
  });
}
