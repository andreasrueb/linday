import * as Router from "@effect/ui/Router";
import * as BrowserHost from "@effect/ui/html/BrowserHost";
import * as BrowserRouter from "@effect/ui/html/BrowserRouter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
// Inter, bundled from rsms's release files: the full font, with the character
// variants index.css turns on (Google Fonts' build of Inter drops them).
import "inter-ui/inter.css";
import "./index.css";
import { App } from "./app/App";
import { AppRoute } from "./app/routes";

/**
 * The app: the root component on `#root`, with the routes at the root of the
 * origin. Electron must not be asked to confirm leaving the page, so the
 * router never warns on unload.
 */
const Main = BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("root")!).pipe(
  Layer.provide(BrowserRouter.layer({ routes: AppRoute, warnOnUnload: false })),
);

Layer.launch(Main).pipe(Effect.runFork);
