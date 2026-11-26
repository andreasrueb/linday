/** Every table, for reactivity keys and for invalidating after bulk writes. */
export const TABLES = [
  "tasks",
  "task_days",
  "time_entries",
  "task_transitions",
  "labels",
  "task_labels",
  "work_schedules",
  "time_off",
  // Integration tables. `integration_secrets` is left out on purpose: no listing may show it.
  "integration_connections",
  "integration_task_links",
  "everhour_task_links",
  "everhour_bookings",
  "everhour_timer_runs",
  "everhour_records",
] as const;
export type TableName = (typeof TABLES)[number];
