/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set by vite.config.ts from apps/desktop/package.json. */
  readonly VITE_LINDAY_VERSION?: string;
  /** "1" only in the build for the desktop upgrade test (`build:e2e-upgrade`). */
  readonly VITE_LINDAY_E2E_UPGRADE?: string;
}
