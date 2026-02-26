import { useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";

export type AppView = "planning" | "today" | "cycles" | "detail";

export default function App() {
  const [view, setView] = useState<AppView>("today");
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);

  const navigateToDetail = (todoId: string) => {
    setSelectedTodoId(todoId);
    setView("detail");
  };

  const navigateBack = () => {
    setSelectedTodoId(null);
    setView("today");
  };

  return (
    <AppLayout activeView={view} onNavigate={(v) => setView(v as AppView)}>
      <div className="flex h-full items-center justify-center text-muted-foreground">
        {view === "planning" && <p>Planning View (coming soon)</p>}
        {view === "today" && <p>Today View (coming soon)</p>}
        {view === "cycles" && <p>Cycles View (coming soon)</p>}
        {view === "detail" && (
          <p>Detail View for {selectedTodoId} (coming soon)</p>
        )}
      </div>
    </AppLayout>
  );
}
