import { useState, useCallback } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { PlanningView } from "@/views/PlanningView";
import { TodayView } from "@/views/TodayView";
import { CyclesView } from "@/views/CyclesView";
import { TodoDetailView } from "@/views/TodoDetailView";

export type AppView = "planning" | "today" | "cycles" | "detail";

export default function App() {
  const [view, setView] = useState<AppView>("today");
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  // Optional initial date for TodayView (set when clicking a future cycle in sidebar)
  const [todayInitialDate, setTodayInitialDate] = useState<string | null>(null);

  const handleNavigate = useCallback((v: string) => {
    // Support "today:YYYY-MM-DD" to open the board on a specific date
    if (v.startsWith("today:")) {
      const date = v.slice(6);
      setTodayInitialDate(date);
      setView("today");
    } else {
      if (v === "today") setTodayInitialDate(null);
      setView(v as AppView);
    }
  }, []);

  const navigateToDetail = (todoId: string) => {
    setSelectedTodoId(todoId);
    setView("detail");
  };

  const navigateBack = () => {
    setSelectedTodoId(null);
    setView("today");
  };

  return (
    <AppLayout activeView={view} onNavigate={handleNavigate}>
      {view === "planning" && (
        <PlanningView onTodoClick={navigateToDetail} />
      )}
      {view === "today" && (
        <TodayView
          key={todayInitialDate}
          initialDate={todayInitialDate}
          onTodoClick={navigateToDetail}
        />
      )}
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
