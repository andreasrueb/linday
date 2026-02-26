---
description: Tauri v2 desktop app with Vite + React frontend, Bun as package manager.
globs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json, *.rs, *.toml"
alwaysApply: false
---

## Package Manager

Use Bun as the package manager (not npm/pnpm/yarn):

- `bun install` for dependencies
- `bun add <pkg>` / `bun add -D <pkg>` for adding packages
- `bun run <script>` for running scripts
- `bunx <package>` instead of `npx`

## Development

This is a **Tauri v2 desktop app**. The frontend is React + Vite, the backend shell is Rust.

- `bun tauri dev` — start the dev server and open the Tauri window
- `bun tauri build` — build the production desktop app
- `bun run dev` — start Vite dev server only (no Tauri window)

## Dev Environment

Managed with **devenv.sh** (Nix). Rust and Bun are provided via devenv, not installed globally.
direnv auto-activates the shell. If tools are missing, run `devenv shell`.

## Frontend

Uses **Vite** for bundling (not Bun.serve or Bun's HTML imports).

- React 19 + TypeScript
- Tailwind CSS v4 via `@tailwindcss/vite` plugin
- shadcn/ui components
- Path alias: `@/` maps to `./src/`

## Storage

Uses **SQLite** via `@tauri-apps/plugin-sql` (not Postgres, not Drizzle).
Database queries are made directly from the frontend — no REST API layer.

## Rust Backend

The `src-tauri/` directory contains the Rust backend. It's minimal — just plugin setup.
Use `cargo add --manifest-path src-tauri/Cargo.toml <crate>` to add Rust dependencies.

## Testing

Use `bun test` for frontend tests.

```ts
import { test, expect } from "bun:test";

test("example", () => {
  expect(1).toBe(1);
});
```
