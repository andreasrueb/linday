import type { IntegrationDescriptor } from "@/data/integrations";
import { LINEAR } from "./plan";

/**
 * Linear owns the ticket text of the tasks it linked and, while connected, which
 * tasks there are: the user creates none. Everything else stays local.
 */
export const linearDescriptor: IntegrationDescriptor = {
  id: LINEAR,
  displayName: "Linear",
  ownedTaskFields: { title: "locked", description: "locked" },
  ownsPulledTime: false,
  ownsNewTasks: true,
};
