import type * as Html from "@effect/ui/html/Html";
import { lastSynced } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { RefreshCw } from "../ui/icons";

/**
 * A connected integration's first lines: who it is connected as, "Sync now"
 * (spinning while it syncs), when it last synced, and the last sync's error.
 */
export const ConnectionHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly connectedAs: string;
    readonly syncing: boolean;
    readonly lastSyncAtMs: number | null;
    readonly lastError: string | null;
    readonly onSync: M;
  },
) => [
  h.div.class("flex flex-wrap items-center gap-2 text-[12px]").children(
    h.span.class("text-foreground").children(options.connectedAs),
    Button(h, { variant: "outline", size: "sm", className: "h-7 gap-1 text-[12px]" })
      .disabled(options.syncing)
      .on("click", options.onSync)
      .children(Icon(h, RefreshCw, cn("size-3", options.syncing && "animate-spin")), "Sync now"),
    h.span.class("text-muted-foreground").children(lastSynced(options.lastSyncAtMs)),
  ),
  options.lastError !== null &&
    h.p.attr("role", "alert").class("text-[12px] text-destructive").children(options.lastError),
];

/** A connected integration's last line: "Disconnect". */
export const DisconnectButton = <M>(h: Html.H<M>, onDisconnect: M) =>
  h.div.children(
    Button(h, { variant: "ghost", size: "sm", className: "text-[12px] text-muted-foreground" })
      .on("click", onDisconnect)
      .children("Disconnect"),
  );
