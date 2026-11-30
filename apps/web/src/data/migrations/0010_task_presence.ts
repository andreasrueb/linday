import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether a task is in the user's list (`listed`) or only time an integration
 * booked on work outside it (`booked`), which shows on its days alone. Every
 * existing task is listed, except the ones Everhour made for its own timers on
 * tasks linday had none for: under the new rule those are booked.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE tasks ADD COLUMN presence TEXT NOT NULL DEFAULT 'listed'
      CHECK (presence IN ('listed', 'booked'))`;
  yield* sql`
    UPDATE tasks SET presence = 'booked'
    WHERE id LIKE 'everhour:%'
      AND EXISTS (SELECT 1 FROM everhour_task_links l WHERE l.task_id = tasks.id AND l.matched_by = 'picked')`;
});
