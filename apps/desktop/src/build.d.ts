/**
 * Set when the main process is bundled (scripts/build-main.ts): `true` only in
 * the build the Electron tests run (`LINDAY_TEST_BUILD=1`), so the released
 * app holds none of the code behind it.
 */
declare const LINDAY_TEST_HOOKS: boolean;
