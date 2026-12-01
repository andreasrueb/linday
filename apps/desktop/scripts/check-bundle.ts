/**
 * Fails when the build in dist/ (main process, preload, web build) contains
 * code only test builds have: run before electron-builder packs it, by
 * `bun run package` and the release workflow.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { testCodeIn } from "../src/releaseChecks";

const dist = path.resolve(import.meta.dirname, "../dist");
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(c?js|html)$/.test(entry.name))
  .map((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return { path: path.relative(dist, file), text: readFileSync(file, "utf8") };
  });

if (!files.some((file) => file.path === "main.js") || !files.some((file) => file.path.startsWith("renderer/"))) {
  process.stderr.write(`check-bundle: ${dist} holds no build; run \`bun run build\` first.\n`);
  process.exit(1);
}
const found = testCodeIn(files);
if (found.length > 0) {
  for (const { path: file, marker } of found) process.stderr.write(`check-bundle: dist/${file} contains "${marker}".\n`);
  process.stderr.write(
    "check-bundle: this is a test build (LINDAY_TEST_BUILD or VITE_LINDAY_E2E_UPGRADE); build again without.\n",
  );
  process.exit(1);
}
process.stdout.write(`check-bundle: no test code in ${files.length} files.\n`);
