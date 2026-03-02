import {
  createRouter,
  createRootRoute,
  createRoute,
  redirect,
  Outlet,
} from "@tanstack/react-router";
import { AppLayout } from "@/components/layout/AppLayout";
import { PlanningView } from "@/views/PlanningView";
import { TodayView } from "@/views/TodayView";
import { CyclesView } from "@/views/CyclesView";
import { TodoDetailView } from "@/views/TodoDetailView";
import { BacklogView } from "@/views/BacklogView";
import { SettingsView } from "@/views/SettingsView";

// ---------------------------------------------------------------------------
// Root layout — sidebar + outlet
// ---------------------------------------------------------------------------

const rootRoute = createRootRoute({
  component: () => (
    <AppLayout>
      <Outlet />
    </AppLayout>
  ),
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/today" });
  },
});

const backlogRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/backlog",
  component: BacklogView,
});

const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/today",
  component: () => <TodayView />,
});

const todayDateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/today/$date",
  component: () => {
    const { date } = todayDateRoute.useParams();
    return <TodayView key={date} initialDate={date} />;
  },
});

const planningRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/planning",
  component: PlanningView,
});

const cyclesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cycles",
  component: CyclesView,
});

const todoDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/todo/$id",
  component: () => {
    const { id } = todoDetailRoute.useParams();
    return <TodoDetailView todoId={id} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsView,
});

// ---------------------------------------------------------------------------
// Route tree & router
// ---------------------------------------------------------------------------

const routeTree = rootRoute.addChildren([
  indexRoute,
  backlogRoute,
  todayRoute,
  todayDateRoute,
  planningRoute,
  cyclesRoute,
  todoDetailRoute,
  settingsRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

// Type-safe router declaration
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
