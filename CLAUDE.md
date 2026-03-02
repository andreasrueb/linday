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
- `bun run check` — run TypeScript checks

## Dev Environment

Managed with **devenv.sh** (Nix). Rust and Bun are provided via devenv, not installed globally.
direnv auto-activates the shell. If tools are missing, run `devenv shell`.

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

Use `bun test` for frontend tests.

```ts
import { test, expect } from "bun:test";

test("example", () => {
  expect(1).toBe(1);
});
```
