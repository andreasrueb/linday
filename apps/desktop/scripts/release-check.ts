/**
 * Run by the release workflow before it builds: the pushed tag
 * (`GITHUB_REF_NAME`) must be `v` and the version in apps/desktop/package.json,
 * every signing and notarisation secret must be there, and no
 * variable that makes a test build may be set.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { releaseProblems } from "../src/releaseChecks";

const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8")) as {
  version: string;
};
const problems = releaseProblems({ tag: process.env.GITHUB_REF_NAME, version, env: process.env });
if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`release-check: ${problem}\n`);
  process.exit(1);
}
process.stdout.write(`release-check: v${version} may be released.\n`);
