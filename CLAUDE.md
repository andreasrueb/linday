---
description: Web-first Bun monorepo with Vite + React frontend and shared package.
globs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json"
alwaysApply: false
---

## Package Manager

Use Bun as the package manager (not npm/pnpm/yarn):

- `bun install` for dependencies
- `bun add <pkg>` / `bun add -D <pkg>` for adding packages
- `bun run <script>` for running scripts
- `bunx <package>` instead of `npx`

## Development

This is a **web-first monorepo**. The primary app is `apps/web`.

- `bun run dev` — start the web app (`apps/web`) in Vite
- `bun run build` — build the web app
- `bun run test` — run web tests
- `bun run test:e2e` — run the Playwright browser tests
- `bun run check` — run TypeScript checks

## Dev Environment

Managed with **devenv.sh** (Nix). Bun is provided via devenv, not installed globally.
direnv auto-activates the shell. If tools are missing, run `devenv shell`.

- `devenv up -d` / `devenv down` — run the web process in the background (port allocated per worktree, starting at 8100)
- `logs [process] [-f]` — show or follow process logs (default: web)
- `work-on <name> [branch]` — create the sibling worktree `../linday-<name>` and run `worktree-setup` in it
- `worktree-setup [source]` — copy the ignored `.env*` and `*.local*` files from the main checkout

## Frontend

Uses **Vite** for bundling (not Bun.serve or Bun's HTML imports).

- React 19 + TypeScript
- Tailwind CSS v4 via `@tailwindcss/vite` plugin
- shadcn/ui components
- Path alias: `@/` maps to `apps/web/src/`
- Shared package: `@linday/shared`

## Storage

Uses **SQLite in the browser** via `sql.js` + IndexedDB persistence (offline-first, local-only by default).
Database queries are made directly from the frontend — no REST API layer.

## Testing

Tests that cannot fail cost review time and prove nothing.

- Before implementing, list how the behaviour can fail (empty or duplicate data, boundaries such
  as midnight or the end of a cycle, state lost on reload). Each item becomes a test or has a
  reason why not.
- Every new or changed test must catch a named, plausible bug. Show it: break the code (revert
  the change or invert the condition), see the intended assertion fail, restore it. Say so when
  you could not.
- Never test constants, configuration, or a mock returning what it was told. Compare whole values
  (`toEqual`) and seed data that makes the assertion meaningful: an empty list passes every
  "sorted" or "all match" check.
- Delete or merge a test that only passes when another test already passes. Never claim a test
  run you did not do.

Use the cheapest suite that can catch the bug:

| Suite   | Command            | Runs                                                            |
| ------- | ------------------ | --------------------------------------------------------------- |
| Unit    | `bun run test`     | `apps/web/src/**/*.test.ts` with `bun:test`: pure logic such as chart math, dates, formatting |
| Browser | `bun run test:e2e` | `apps/web/e2e/*.spec.ts` with Playwright against the production build |

Browser tests:

- Cover one realistic user journey and its main failure, and end with an independent check, such
  as a reload proving the data was saved.
- Import `test` and `expect` from `apps/web/e2e/fixtures`: a test fails if the page throws or logs
  a console error.
- Every test starts in a fresh browser context with an empty database, so it creates the data it
  asserts on.
- Wait for the state you need (Playwright's auto-waiting `expect`), never for time.
- Install the browser once with `bunx playwright install chromium` in `apps/web`. Set
  `E2E_BASE_URL` to run against an already running app instead of a fresh build.
