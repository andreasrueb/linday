import { type ReactNode, useEffect, useRef, useState } from "react";
import { db } from "@/lib/db";
import { Sidebar } from "./Sidebar";

interface AppLayoutProps {
  children: ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const [ready, setReady] = useState(false);
  const rolledOver = useRef(false);

  useEffect(() => {
    if (rolledOver.current) return;
    rolledOver.current = true;
    db.cycles.rollover().then(() => setReady(true));
  }, []);

  if (!ready) return null;

  return (
    <div className="flex h-screen">
      <Sidebar />
      <main className="flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
