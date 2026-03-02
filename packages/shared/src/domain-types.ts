export type CycleItemStatus = "todo" | "in_progress" | "done";

export type TaskStatus = "backlog" | "planned" | "in_progress" | "done";

export interface Task {
  id: string;
  title: string;
  description: string | null;
  estimateMinutes: number | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  status: TaskStatus;
  labels: Label[];
}

export interface CycleItem {
  id: string;
  taskId: string;
  cycleId: string;
  status: CycleItemStatus;
  estimateMinutes: number | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  task: Task;
  timeEntries: TimeEntry[];
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface TimeEntry {
  id: string;
  cycleItemId: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
}

export interface StatusTransition {
  id: string;
  cycleItemId: string;
  fromStatus: string | null;
  toStatus: string;
  transitionedAt: string;
}

export interface CycleStat {
  cycleId: string;
  totalItems: number;
  completedItems: number;
  inProgressItems: number;
  todoItems: number;
  totalEstimateMinutes: number;
  completedEstimateMinutes: number;
  totalTrackedSeconds: number;
}

export interface CycleTimeEntry {
  id: string;
  cycleItemId: string;
  taskTitle: string;
  cycleItemStatus: CycleItemStatus;
  estimateMinutes: number | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
}
