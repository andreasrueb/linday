# Linday

Linday tracks time against estimates by local day. The macOS Electron shell (`apps/desktop`)
runs the Vite app (`apps/web`). In web code, `@/` maps to `apps/web/src/`.

## Run from the repo root

- Run `bun install` on a fresh checkout. `devenv shell` provides Bun and Node if needed.
- `bun run dev` starts Vite. `bun run dev:desktop` also launches Electron.
  `bun run demo` opens sample data in Chromium ([setup](README.md#run-from-source)).
- Run one file with `bun test ./packages/shared/src/decide.test.ts`. For code changes, run
  `bun run check` (TypeScript and Effect diagnostics), `bun run lint` and `bun run test` (all workspaces).

## Effect 4

- Search `apps/web/node_modules/effect/AGENTS.md` for examples and the adjacent `src/ui/` for UI APIs.
- Use subpath imports (`import * as Effect from "effect/Effect"`) and `Effect.fn("Service.method")` for service methods.
  Define shapes once with `Schema` and derive `type X = typeof X.Type`.
- Use `effect/ui` and Tailwind primitives in `@/ui/`. Keep `init`, `update` and `view` pure.
  Put queries and commands in `@/io/`. If an update unmounts a dialog, its write may never start.
  Close on success or issue the write from a parent that stays mounted.
- Use `Clock` in services and `GetNow` (`@/app/clock.ts`) in views. Use `dayOf` and `nextMidnight` from
  `@linday/shared` for local days, which can span 23 or 25 hours.

## Data and sync

- Trace a write through UI, services, domain and tests with `git grep -n AddLabelByName -- '*.ts'`.
- Keep write rules pure in `packages/shared/src/decide.ts`. Route core writes through `@/data/Commands.ts`
  for ownership checks, hooks and refresh after commit. Use `executeAll` for atomic batches.
- Build queries in `@/data/Reads.ts` with `findOne` or `findAll` from `@/data/rows.ts`.
  List every table the query reads in `liveRead` (`@/io/live.ts`) to prevent stale views.
- Register descriptors in `@/integrations/installed.ts`. Keep network calls out of transaction hooks.
  Use `toTheEnd` (`@/data/transaction.ts`) for remote calls followed by local writes.
- Never edit shipped migrations. Add a numbered file in `@/data/migrations/`, register it in `@/data/migrations.ts`
  and test upgrades from the previous schema in `@/data/migrations.test.ts`.
- Use `openImage` (`@/data/databaseImage.ts`) for SQLite imports. Writing directly to a `SqliteClient#import`
  database can corrupt the WASM heap. Keep secrets out of backups.
- Preserve `app://linday` for OPFS storage and `productName` (`Linday`) for the data directory and Keychain.

## Tests

- Reproduce bugs in a test beside the code. Use `packages/shared/src/fixtures.ts` for domain cases
  and `runTest` with `setLocalTime` (`@/data/testing.ts`) for in-memory SQLite and a test clock.
- See `@/components/CommandPalette.*.test.ts` for Story (state), Scene (interactions) and Play (real services).
- Run `bun run test:e2e` for browser behavior and `bun run test:e2e:desktop` for native macOS behavior.
  Import `test` and `expect` from the app's `e2e/fixtures.ts`.
