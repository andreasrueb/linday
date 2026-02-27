export type TodoStatus = "backlog" | "todo" | "in_progress" | "done";

export interface Todo {
  id: string;
  title: string;
  description: string | null;
  status: TodoStatus;
  estimateMinutes: number | null;
  cycleId: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  todoLabels: { label: Label }[];
  timeEntries: TimeEntry[];
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface TimeEntry {
  id: string;
  todoId: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
}

export interface StatusTransition {
  id: string;
  todoId: string;
  fromStatus: string | null;
  toStatus: string;
  transitionedAt: string;
}

export interface CycleStat {
  cycleId: string;
  totalTodos: number;
  completedTodos: number;
  inProgressTodos: number;
  totalEstimateMinutes: number;
  totalTrackedSeconds: number;
}

export interface CycleTimeEntry {
  id: string;
  todoId: string;
  todoTitle: string;
  todoStatus: TodoStatus;
  estimateMinutes: number | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
}
