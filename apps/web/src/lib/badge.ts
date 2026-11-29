import type { TaskStatus } from "@linday/shared";

/** What a badge shows; boards and lists derive it from the task's state. */
export type BadgeStatus = "backlog" | "todo" | "paused" | "in_progress" | "done";

/** The badge of a task: running, paused (started but not running), done, or not started. */
export const taskBadge = (status: TaskStatus, running: boolean): BadgeStatus =>
  status === "done" ? "done" : running ? "in_progress" : status === "started" ? "paused" : "todo";
