import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlert, CircleCheck, CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useNow } from "@/atoms/clock";
import { everhourAttentionAtom, everhourConnectionAtom, everhourStatusAtom } from "@/atoms/everhour";
import { useToday } from "@/atoms/today";
import type { EverhourAttention, EverhourConnection } from "@/integrations/everhour/EverhourSync";
import { type EverhourPill, needsYouCount, pillOf, runningSeconds } from "@/integrations/everhour/status";
import { formatMinutes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EverhourPanel } from "./EverhourPanel";

const NO_ATTENTION: EverhourAttention = { refused: [], unmatched: [], elsewhere: [] };

/**
 * The Everhour status in the top bar, while Everhour is connected: one pill
 * that says whether the tracked time is in Everhour, and opens the details.
 */
export function EverhourStatus() {
  const connection = Option.getOrNull(
    AsyncResult.getOrElse(useAtomValue(everhourConnectionAtom), () => Option.none<EverhourConnection>()),
  );
  return connection === null ? null : <Connected connection={connection} />;
}

/** The words on the pill; `quiet` is the part shown muted. */
const pillText = (pill: EverhourPill, todayS: number): { readonly text: string; readonly quiet?: string } => {
  switch (pill._tag) {
    case "Problem":
      return { text: pill.message };
    case "Offline":
      return { text: pill.toSendS > 0 ? `Offline, ${formatMinutes(pill.toSendS)} to send` : "Offline" };
    case "NeedsYou":
      return { text: `${pill.count} to check` };
    case "Sending":
      return { text: pill.toSendS > 0 ? `Sending ${formatMinutes(pill.toSendS)}` : "Sending" };
    case "InSync":
      return { text: formatMinutes(todayS), quiet: "today" };
  }
};

const PILL_ICON = {
  Problem: TriangleAlert,
  Offline: CloudOff,
  NeedsYou: CircleAlert,
  Sending: RefreshCw,
  InSync: CircleCheck,
} as const;

const PILL_STYLE = {
  Problem: "bg-destructive/10 font-medium text-destructive",
  Offline: "text-sidebar-foreground/60 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
  NeedsYou: "bg-amber-100 font-medium text-amber-900",
  Sending: "text-sidebar-foreground/60 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
  InSync: "text-sidebar-foreground hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
} as const;

function Connected({ connection }: { connection: EverhourConnection }) {
  const status = AsyncResult.getOrElse(useAtomValue(everhourStatusAtom), () => null);
  const attention = AsyncResult.getOrElse(useAtomValue(everhourAttentionAtom), () => NO_ATTENTION);
  const today = useToday();
  const now = useNow(status?.timer._tag === "Running");
  const [open, setOpen] = useState(false);
  if (status === null) return null;

  const pill = pillOf({
    lastError: connection.lastError,
    reachable: status.reachable,
    needsYou: needsYouCount(attention, status.timer),
    toSendS: status.toSendS,
    timer: status.timer,
  });
  const liveS = runningSeconds(status.timer, today, now);
  const todayS = (status.week.find((day) => day.day === today)?.seconds ?? 0) + liveS;
  const { text, quiet } = pillText(pill, todayS);
  const label = quiet === undefined ? text : `${text} ${quiet}`;
  const Icon = PILL_ICON[pill._tag];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Everhour: ${label}`}
          title={`Everhour: ${label}`}
          className={cn("mr-1 flex max-w-64 items-center gap-1.5 rounded-md px-2 py-1 text-[12px]", PILL_STYLE[pill._tag])}
        >
          <Icon className={cn("size-[14px] shrink-0", pill._tag === "InSync" && "text-green-600")} />
          <span className="truncate tabular-nums">{text}</span>
          {quiet !== undefined && <span className="text-sidebar-foreground/50">{quiet}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-[380px] overflow-y-auto p-0 text-[12px]"
      >
        <EverhourPanel
          connection={connection}
          status={status}
          attention={attention}
          problem={pill._tag === "Problem"}
          today={today}
          now={now}
          liveS={liveS}
          onNavigate={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
