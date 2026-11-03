import type { ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import { startupAtom } from "@/atoms/data";
import { Sidebar } from "./Sidebar";

interface AppLayoutProps {
  children: ReactNode;
}

/**
 * Opens the database and carries unfinished items over to today before
 * showing the app. When the day changes, it carries over again and remounts
 * the app for the new day.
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
        <Sidebar />
        <main className="flex-1 overflow-hidden">{children}</main>
      </div>
    ),
  });
}
