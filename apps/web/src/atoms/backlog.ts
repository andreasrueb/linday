import { useMemo } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { TaskSummary } from "@/data/Reads";
import { visibleTasks } from "@/lib/backlogView";
import { backlogAtom } from "./data";
import { linearKeysAtom } from "./linear";
import { useToday } from "./today";
import { backlogSearchAtom, backlogViewAtom } from "./ui";

const NO_TASKS: ReadonlyArray<TaskSummary> = [];
const NO_KEYS: ReadonlyMap<string, string> = new Map();

/**
 * The backlog as the list and the drawer show it: `all` its tasks, and the
 * ones `visible` under the current search, filters and sort, in that order.
 */
export function useBacklog() {
  const result = useAtomValue(backlogAtom(useToday()));
  const all = AsyncResult.getOrElse(result, () => NO_TASKS);
  const keys = AsyncResult.getOrElse(useAtomValue(linearKeysAtom), () => NO_KEYS);
  const view = useAtomValue(backlogViewAtom);
  const query = useAtomValue(backlogSearchAtom);
  const visible = useMemo(() => visibleTasks(all, keys, view, query), [all, keys, view, query]);
  return { result, all, visible, keys, view, query };
}
