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

This monorepo holds the web app `apps/web` and the macOS desktop app `apps/desktop`, an Electron
shell around the same web build.

- `bun run dev` — start the web app (`apps/web`) in Vite
- `bun run dev:desktop` — start Vite on a free port and open Electron against it
- `bun run build` — build the web app
- `bun run package:desktop` — build an unsigned arm64 `.dmg` into `apps/desktop/release`
- `bun run test` — run unit tests
- `bun run test:e2e` — run the Playwright browser tests
- `bun run test:e2e:desktop` — run the Playwright Electron tests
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

## Effect

The app is built on **Effect 4** (`effect`, `@effect/*`). Prefer an Effect module over a hand-written
or third-party one: `DateTime` for dates and time zones (no date-fns, no day math on `Date`),
`Schema` for data shapes and validation, `Context.Service` + `Layer` for services, tagged errors
(`Schema.TaggedError`) for expected failures, `SecureRandom` for ids, `Clock` for the current time.

- `packages/shared`: the domain model (`Task`, `TaskDay`, `TimeEntry`, ...), the
  `Command` union and the pure `decide(command, context, env)` that turns a command into the list
  of writes (`Change`s) or a `CommandRejected`. All rules live there: one running timer, the
  midnight stop and split, carry-over, planning, ownership by integrations. `eventsOf(changes)`
  derives the `DomainEvent`s; `derive.ts` holds read-time helpers (`runningMsOn`, `statusOnDay`).
  `schedule.ts` holds the work schedule: versions that each start on a day (`scheduleOn`,
  `targetMinutesOn`), with a default while none is saved, where a day lies on the clock
  (`workdayPlanOn`) and when its hours are done (`finishAtMs`). A break is never recorded: it is
  the time the timer was stopped, derived from the gaps between tracked work (`pausesOf`).
  Time off (`TimeOff`) takes hours off a day: a full day, half of it, or minutes, on every day of
  a range, without a time of day (`timeOffMinutesOn`, `targetMinutesOn`); the day's place on the
  clock (`workdayPlanOn`) and so the review chart stay as scheduled. linday never enters it:
  a source (an integration) sends what it holds for a range of days with `ReplaceTimeOff`, which
  adds and updates entries by the source's id and removes those that are gone there.
  The settings form never changes days that are over unless asked: changing the version in force
  saves a new version from today (`saveCommands` in `apps/web/src/lib/schedule.ts`).
- `apps/web/src/data`: `Commands` (the only write path: loads the context, runs `decide`, writes,
  calls the integration hooks, invalidates the touched tables after commit), `Reads` (one statement
  per screen), `Admin` (backup, checked import, reset), `invariants.ts` (rules across rows),
  `integrations.ts` (empty hooks for later integrations), migrations, `AppLayer` (browser) and
  `testing.ts` (in-memory database, `TestClock`, fixed time zone, `countStatements`).
- `apps/web/src/atoms`: the React side via `effect/reactivity` atoms and `@effect/atom-react`. Read
  with `useAtomValue` (an `AsyncResult`), write with `useAtomSet(fn, { mode: "promise" })`. Mutation
  atoms use `concurrent: true`, so a new call never interrupts (and rolls back) one in progress.
  Give every atom a label (`Atom.withLabel`, or `live("name", tables)` for queries, which also lists
  the tables the query reads). Writes go through `commandFn` / `commandsFn`; the day board shows a
  drop at once with `moveOnBoardFn`, which projects the commands with the same `decide`
  (`lib/boardProjection.ts`) until the saved board replaces it.

- The overtime balance: `balance.ts` in `@linday/shared` counts each day from the start
  (`BalanceStart`: a first day and the balance before it) up to yesterday as worked less target,
  plus dated `BalanceCorrection`s (payouts, caps); today joins at midnight. With Everhour connected,
  its day total (`everhour_days`, written by the pull and by `readHistory` for older months) counts
  over linday's own time. `lib/balance.ts` groups the days and finds the days before linday knows
  the time; screens: Review (Balance | Days), the chip on Today, the line above Week, Settings.

- Time off on screen: `lib/timeOff.ts` says a day's time off in words (`dayOffOn`), shown with
  `TimeOffChip` / `TimeOffBadge` (grey on purpose: neither done nor a problem) and the
  `time-off-hatch` pattern. The Everhour sync reads it about hourly, and at once on "Sync now"
  (`integrations/everhour/timeOff.ts`: Everhour answers with the whole team's, only the user's own
  rows are read; a read that fails changes nothing).

- `apps/web/src/components/palette`: the command palette (⌘K, or C for a new task), mounted once
  in `AppLayout`. What it computes from typed text (ranking, durations, days) is pure and lives in
  `lib/palette.ts`; it writes only through `commandsFn`, `createTaskFn` and `addTimeEntryFn`.

- `apps/web/src/components/backlog/BacklogFilterBar.tsx`: the backlog's search field ("/") and the
  one button holding its sort, grouping and filters, mounted by the backlog list and the drawer,
  which show the same view (`backlogViewAtom`, `backlogSearchAtom`). What a view shows is pure and
  lives in `lib/backlogView.ts`. Read the backlog with `useBacklog()`: a drop index refers to the
  tasks shown, never to the whole backlog.

Most model knowledge is Effect 3. For the Effect 4 API, read the docs and source shipped in the
package: `apps/web/node_modules/effect/AGENTS.md`, `ai-docs/` and `src/` there.

- Import modules as namespaces from their subpath: `import * as Effect from "effect/Effect"`,
  `import * as SqlClient from "effect/sql/SqlClient"`, not `import { Effect } from "effect"`.
- Service methods are `Effect.fn("Service.method")`, which gives each a tracing span.
  `Effect.fnUntraced` is for helpers inside an operation that already has one.
- Queries are built once per service with `findAll` / `findOne` from `data/rows.ts` (`SqlSchema`
  with a request and a result schema). A failed query or a row not matching its schema dies.
- Never write core tables outside `Commands`. A new behaviour is a command (or a change to one) in
  `decide`, tested there first; `Commands` only needs a new context query or `Change` statement.
- Users keep their data in the browser across releases: every schema change is a new file in
  `data/migrations/`, listed in `data/migrations.ts`. Never edit a migration that has shipped, and
  test a new one against data written under the previous schema.
- `bun run check` also runs the Effect language service (`@effect/language-service`, configured
  in `tsconfig.base.json`, so it covers `packages/shared` too). It rejects `Date`, `setTimeout`,
  `Math.random`, `console`, `JSON.parse` and unnamed Effect functions; turn a rule off in one file
  only with a reason, as in
  `// @effect-diagnostics preferSchemaOverJson:off - why`.

## Desktop

`apps/desktop` is the macOS app: the window shows the web build, and a menu bar item shows the
running timer. The web app stays the whole app; the desktop shell adds only native features.

- The packaged app serves the web build from `app://linday` (`protocol.handle` on a standard,
  secure scheme), a fixed origin, so the OPFS database persists across releases. Never change the
  scheme or host: users would lose their data. Development loads the Vite server instead
  (`LINDAY_DEV_URL`), with its own data directory ("Linday Dev").
- The renderer is sandboxed. The preload (`preload.ts`) exposes `window.lindayDesktop`, typed in
  `apps/web/src/lib/desktop.ts`; the web app checks for it and runs without it in a browser.
  `DesktopSync` reports the running timer and the task to continue after a pause, and pauses the
  timer or starts that task again on request; the main process validates every IPC payload with
  `Schema`.
- Closing the window hides it: the renderer holds the database and keeps the menu bar current.
  The app quits from the menu bar or with ⌘Q. A single instance lock keeps a second launch from
  opening the database twice.
- The main process and preload are bundled with `bun build` (no runtime `node_modules`), so
  electron-builder packs only `dist/` and `resources/`.

## Storage

**SQLite in the browser** via `effect/sql` and `@effect/sql-sqlite-wasm`: wa-sqlite in a dedicated
worker, stored in OPFS (offline-first, local-only). Queries run directly from the frontend, with no
REST API layer. Every command invalidates the tables it
wrote once, after its transaction commits, which refreshes the atoms reading them (row hooks are
off). OPFS allows one open connection, so the app runs in one tab at a time. Unit tests run the
same services on the same wa-sqlite build in memory (`SqliteClient.makeMemory`), so constraints and
SQL behave as in the browser.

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
| Unit    | `bun run test`     | `packages/shared/src/**/*.test.ts` (rules in `decide`), `apps/web/src/**/*.test.ts` and `apps/desktop/src/**/*.test.ts` with `bun:test`: pure logic, and data services through `runTest` from `src/data/testing.ts` |
| Browser | `bun run test:e2e` | `apps/web/e2e/*.spec.ts` with Playwright against the production build |
| Desktop | `bun run test:e2e:desktop` | `apps/desktop/e2e/*.spec.ts` with Playwright's Electron support against the built app; only for what the browser suite cannot reach (menu bar, window lifecycle, `app://` storage) |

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
- Electron tests import from `apps/desktop/e2e/fixtures` and start the app with `launchDesktop()`
  (again for a restart; the data directory stays). Set `E2E_PACKAGED_APP` to the executable in
  `release/mac-arm64/Linday.app` to test a packaged build.
