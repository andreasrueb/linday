import { useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { PlanningView } from "@/views/PlanningView";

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
      {view === "planning" && (
        <PlanningView onTodoClick={navigateToDetail} />
      )}
      {view === "today" && (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          <p>Today View (coming soon)</p>
        </div>
      )}
      {view === "cycles" && (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          <p>Cycles View (coming soon)</p>
        </div>
      )}
      {view === "detail" && (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          <p>Detail View for {selectedTodoId} (coming soon)</p>
        </div>
      )}
    </AppLayout>
  );
}
