/**
 * Development: starts the web app's Vite server on a free port, builds the
 * main process and opens Electron against it. Quitting Electron stops Vite.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { createServer } from "vite";

const desktopDir = path.resolve(import.meta.dirname, "..");
const webDir = path.resolve(desktopDir, "../web");

const build = spawnSync("bun", ["run", "build:main"], { cwd: desktopDir, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const server = await createServer({
  configFile: path.join(webDir, "vite.config.ts"),
  root: webDir,
  server: { port: 8150, strictPort: false },
});
await server.listen();
const local = server.resolvedUrls?.local[0];
if (local === undefined) throw new Error("Vite did not report a local URL");
// The window's origin holds its data: keep it on localhost, as before the
// server was bound to 127.0.0.1, which localhost reaches too.
const url = local.replace("//127.0.0.1:", "//localhost:");

// A shell started from an Electron app (an editor, a terminal) may set
// ELECTRON_RUN_AS_NODE, which would start plain Node.
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const electron = spawn(path.join(desktopDir, "node_modules/.bin/electron"), [desktopDir], {
  stdio: "inherit",
  env: { ...env, LINDAY_DEV_URL: url },
});
electron.on("exit", async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
