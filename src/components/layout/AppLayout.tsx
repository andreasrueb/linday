import type { ReactNode } from "react";
import { Sidebar } from "./Sidebar";

interface AppLayoutProps {
  children: ReactNode;
  activeView: string;
  onNavigate: (view: string) => void;
}

export function AppLayout({ children, activeView, onNavigate }: AppLayoutProps) {
  return (
    <div className="flex h-screen">
      <Sidebar activeView={activeView} onNavigate={onNavigate} />
      <main className="flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
