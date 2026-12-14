import path from "node:path";

/**
 * The origin the packaged app serves the web build from. Never change it: the
 * users' OPFS database is stored under this origin.
 */
export const APP_SCHEME = "app";
const APP_HOST = "linday";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/**
 * Whether `candidateUrl` stays on the same scheme and host as `startUrl`.
 * Compares `protocol` and `host` rather than `.origin`, because non-special
 * schemes (`app://linday` and `file://`) both report `origin === "null"`,
 * which would otherwise treat `file://` as matching `app://linday`.
 */
export function isAllowedAppUrl(startUrl: string, candidateUrl: string): boolean {
  const start = URL.parse(startUrl);
  const candidate = URL.parse(candidateUrl);
  if (start === null || candidate === null) return false;
  return candidate.protocol === start.protocol && candidate.host === start.host;
}

/**
 * The servers the web app talks to: Linear (`integrations/linear/LinearApi.ts`)
 * and Everhour (`integrations/everhour/EverhourApi.ts`). A new one is added here
 * too, or the window refuses to connect to it.
 */
export const API_ORIGINS: ReadonlyArray<string> = ["https://api.linear.app", "https://api.everhour.com"];

/**
 * The Vite server the window loads instead of the web build, or `undefined`.
 * Only an app started from the source honours LINDAY_DEV_URL: a packaged app
 * would otherwise load any origin it is given into the window that holds the
 * preload bridge, with the user's secrets behind it.
 */
export function devUrlOf(options: { readonly packaged: boolean; readonly devUrl: string | undefined }): string | undefined {
  if (options.packaged || options.devUrl === undefined || options.devUrl === "") return undefined;
  return options.devUrl;
}

/**
 * The Content-Security-Policy of the packaged app, sent with every file it
 * serves (the worker gets its own from its response). Only the app's own
 * files run; WebAssembly may compile, for wa-sqlite; the window connects to
 * its own files and the given API origins only. Inline style attributes are
 * allowed, because Effect UI writes `.style(...)` as a `style` attribute;
 * style elements and sheets still come from the app's own files only.
 */
export function contentSecurityPolicy(apiOrigins: ReadonlyArray<string>): string {
  return [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    ["connect-src 'self'", ...apiOrigins].join(" "),
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** How the protocol handler answers a request: a refusal, or the file to serve. */
type RendererRoute =
  | { readonly _tag: "Refuse"; readonly status: 400 | 404 | 405 }
  /** `orIndex`: a client route (no file extension) gets index.html when there is no such file. */
  | { readonly _tag: "File"; readonly file: string; readonly orIndex: boolean };

/**
 * Where a request to the app's origin goes, inside `rendererDir` (the web
 * build). Only GET and HEAD to the app's host are served; a path that is not
 * valid percent-encoding, holds a NUL or leaves `rendererDir` is refused.
 */
export function routeRendererRequest(rendererDir: string, method: string, url: string): RendererRoute {
  if (method !== "GET" && method !== "HEAD") return { _tag: "Refuse", status: 405 };
  const parsed = URL.parse(url);
  if (parsed === null || parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) {
    return { _tag: "Refuse", status: 404 };
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return { _tag: "Refuse", status: 400 };
  }
  if (pathname.includes("\0")) return { _tag: "Refuse", status: 400 };
  const file = path.join(rendererDir, pathname);
  if (!file.startsWith(rendererDir + path.sep)) return { _tag: "Refuse", status: 404 };
  return { _tag: "File", file, orIndex: path.extname(pathname) === "" };
}
