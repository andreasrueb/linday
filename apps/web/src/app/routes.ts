import * as Command from "effect/ui/Command";
import * as Route from "effect/ui/Route";
import * as Router from "effect/ui/Router";
import { Day } from "@linday/shared";
import * as Schema from "effect/Schema";

/**
 * The app's routes, at the root of the origin. Build links with
 * `AppRoute.print`, never by hand.
 */
export const AppRoute = Route.union({
  /** Redirects to Today. */
  Index: Route.make("/"),
  Today: Route.make("/today"),
  /** Another day's board. */
  TodayOn: Route.make("/today/:date", { params: { date: Day } }),
  /** The "Week" tab: the planning days from today. */
  Planning: Route.make("/planning"),
  Backlog: Route.make("/backlog"),
  /** The "Review" tab: the balance, or the timeline of days; at its first name's path, so links keep working. */
  Review: Route.make("/cycles"),
  /** Review with the balance shown: where the balance on Today and Week links to. Redirects to Review. */
  Balance: Route.make("/cycles/balance"),
  Task: Route.make("/todo/:id", { params: { id: Schema.String } }),
  Settings: Route.make("/settings"),
  NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/** Goes to a task's page. */
export const openTask = (id: string) => Router.push(AppRoute, AppRoute.Task({ params: { id } })).pipe(Command.asNoop);

/** The three tabs of the top bar, with the digit that opens each with ⌘. */
export const TABS = [
  { route: AppRoute.Today(), label: "Today", key: "1" },
  { route: AppRoute.Planning(), label: "Week", key: "2" },
  { route: AppRoute.Review(), label: "Review", key: "3" },
] as const;

/** Whether `route` belongs to `tab`: Today also covers another day's board. */
export const inTab = (route: AppRoute, tab: AppRoute["_tag"]): boolean =>
  route._tag === tab || (tab === "Today" && route._tag === "TodayOn");
