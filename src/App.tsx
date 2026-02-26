import { useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { PlanningView } from "@/views/PlanningView";
import { TodayView } from "@/views/TodayView";
import { CyclesView } from "@/views/CyclesView";
import { TodoDetailView } from "@/views/TodoDetailView";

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
      {view === "today" && <TodayView onTodoClick={navigateToDetail} />}
      {view === "cycles" && <CyclesView />}
      {view === "detail" && selectedTodoId && (
        <TodoDetailView
          todoId={selectedTodoId}
          onBack={navigateBack}
          onTodoClick={navigateToDetail}
        />
      )}
    </AppLayout>
  );
}
