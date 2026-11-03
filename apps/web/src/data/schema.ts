/** Every table, for reactivity keys and for invalidating after bulk writes. */
export const TABLES = ["tasks", "task_days", "time_entries", "task_transitions", "labels", "task_labels"] as const;
export type TableName = (typeof TABLES)[number];
