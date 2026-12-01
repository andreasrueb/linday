/**
 * Bundles the main process (dist/main.js) and the preload (dist/preload.cjs)
 * with `bun build`, Electron left out: the app ships no node_modules.
 *
 * `LINDAY_TEST_BUILD=1` builds in the hooks the Electron tests use
 * (`LINDAY_TEST_HOOKS` in main.ts: the menu bar exposed to the test, another
 * web build to serve). Without it the constant is `false` and the bundler
 * drops that code, so a normal or released app holds none of it.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const desktopDir = path.resolve(import.meta.dirname, "..");
const testBuild = process.env.LINDAY_TEST_BUILD === "1";

const bundle = (entry: string, format: "esm" | "cjs", file: string) => {
  const result = spawnSync(
    "bun",
    [
      "build",
      `src/${entry}`,
      "--target=node",
      `--format=${format}`,
      "--external",
      "electron",
      "--define",
      `LINDAY_TEST_HOOKS=${testBuild}`,
      "--outfile",
      `dist/${file}`,
    ],
    { cwd: desktopDir, stdio: "inherit" },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
};

bundle("main.ts", "esm", "main.js");
bundle("preload.ts", "cjs", "preload.cjs");
process.stdout.write(`Built the main process${testBuild ? " with the test hooks" : ""}.\n`);
