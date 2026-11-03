/** Every table, for invalidating queries after bulk writes. */
export const TABLES = [
  "tasks",
  "labels",
  "task_labels",
  "cycle_items",
  "time_entries",
  "status_transitions",
] as const;
export type TableName = (typeof TABLES)[number];
