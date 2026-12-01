/**
 * Checks a release must pass before it is built and before it is packaged
 * (scripts/release-check.ts, scripts/check-bundle.ts), without the file
 * system or the environment, so they are unit tested.
 */

/**
 * Text only test builds contain: the upgrade test's migration (the web build
 * with `VITE_LINDAY_E2E_UPGRADE=1`) and the main process's test hooks
 * (`LINDAY_TEST_BUILD=1`).
 */
export const TEST_ONLY_MARKERS = ["e2e_upgrade", "lindayTray", "LINDAY_E2E_RENDERER"] as const;

export interface BuiltFile {
  /** The path, for the report. */
  readonly path: string;
  readonly text: string;
}

/** Every test-only marker found in the built files, by file. */
export function testCodeIn(files: ReadonlyArray<BuiltFile>): ReadonlyArray<{ readonly path: string; readonly marker: string }> {
  return files.flatMap((file) =>
    TEST_ONLY_MARKERS.filter((marker) => file.text.includes(marker)).map((marker) => ({ path: file.path, marker })),
  );
}

/** Variables that turn a build into a test build; none may be set for a release. */
export const TEST_BUILD_VARIABLES = [
  "VITE_LINDAY_E2E_UPGRADE",
  "LINDAY_E2E",
  "LINDAY_E2E_RENDERER",
  "LINDAY_TEST_BUILD",
] as const;

/**
 * What signing (`CSC_*`) and notarisation (`APPLE_API_*`, the key as a file
 * path) need. electron-builder skips either with a warning when they are
 * missing; a release must fail instead.
 */
export const RELEASE_SECRETS = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"] as const;

/**
 * Why a release may not be built from this tag, version and environment;
 * empty when it may. The tag is `v` and the version in apps/desktop/package.json.
 */
export function releaseProblems(release: {
  readonly tag: string | undefined;
  readonly version: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): ReadonlyArray<string> {
  const problems: Array<string> = [];
  if (!/^\d+\.\d+\.\d+$/.test(release.version)) {
    problems.push(`The version ${release.version} in apps/desktop/package.json is not MAJOR.MINOR.PATCH.`);
  }
  if (release.tag !== `v${release.version}`) {
    problems.push(`The tag ${release.tag ?? "(none)"} is not v${release.version}, the version in apps/desktop/package.json.`);
  }
  for (const name of TEST_BUILD_VARIABLES) {
    if (release.env[name] !== undefined) problems.push(`${name} is set: it makes a test build.`);
  }
  for (const name of RELEASE_SECRETS) {
    if (!release.env[name]) problems.push(`${name} is missing.`);
  }
  return problems;
}
