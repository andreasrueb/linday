---
description: Bun monorepo with a Vite + Effect UI web app, its macOS desktop shell and a shared package.
globs: "*.ts, *.html, *.css, *.js, package.json"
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
- `bun run package:desktop` — build an unsigned arm64 `.dmg` and `.zip` into `apps/desktop/release`
- `bun run test` — run unit tests
- `bun run test:e2e` — run the Playwright browser tests
- `bun run test:e2e:desktop` — run the Playwright Electron tests
- `bun run check` — run TypeScript checks
- `bun run lint` — run Biome's lint rules (unused imports and variables, focused tests)
- `bun run format` — format with Biome (`biome.json`: double quotes, semicolons, trailing commas,
  130 columns; migrations are never reformatted)

## Dev Environment

Managed with **devenv.sh** (Nix). Bun is provided via devenv, not installed globally.
direnv auto-activates the shell. If tools are missing, run `devenv shell`.

- `devenv up -d` / `devenv down` — run the web process in the background (port allocated per worktree, starting at 8100)
  on 127.0.0.1 only; `LINDAY_DEV_HOST=0.0.0.0` opens it to the network
- `logs [process] [-f]` — show or follow process logs (default: web)
- `work-on <name> [branch]` — create the sibling worktree `../linday-<name>` and run `worktree-setup` in it
- `worktree-setup [source]` — copy the ignored `.env*` and `*.local*` files from the main checkout

## Frontend

Uses **Vite** for bundling (not Bun.serve or Bun's HTML imports).

- **Effect UI** (`@effect/ui`, `@effect/ui-kit`) + TypeScript, no React (see "Effect UI" below)
- Tailwind CSS v4 via `@tailwindcss/vite` plugin; icons from `lucide` (`ui/icons.ts`)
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
  clock (`workdayPlanOn`) and so the review chart stay as scheduled. Each entry belongs to a
  source, keyed by its id. An integration sends what it holds for a range of days with
  `ReplaceTimeOff`, which adds and updates entries by the source's id and removes those that are
  gone there. The user enters their own under `OWN_TIME_OFF` with `SaveTimeOff` and
  `DeleteTimeOff`, past days included; `ReplaceTimeOff` never touches them, and the user never
  touches an integration's. Entries on one day add up, capped at its hours, whatever their source.
  Only the user's are in the backup.
  The settings form never changes days that are over unless asked: changing the version in force
  saves a new version from today (`saveCommands` in `apps/web/src/lib/schedule.ts`).
- `apps/web/src/data`: `Commands` (the only write path: loads the context, runs `decide`, writes,
  calls the integration hooks, invalidates the touched tables after commit), `Reads` (one statement
  per screen), `Admin` (backup, checked import, reset), `invariants.ts` (rules across rows),
  `integrations.ts` (what an integration declares, its `IntegrationDescriptor`, and the hooks the
  core calls), migrations, `AppLayer` (browser) and `testing.ts` (in-memory database, `TestClock`,
  fixed time zone, `countStatements`).
- Integrations: the core (`packages/shared`, `data/`, generic components and pages) knows them only
  through their descriptors, listed once in `integrations/installed.ts`: owned task fields, whether
  it owns the time it pulls (its entries are `<id>:...`) or the new tasks, its own tables (emptied
  by a reset, never in a backup), `onChange` (inside every command's transaction) and `onImport`
  (after an import replaced the tasks). Screens take an integration's name from there
  (`lib/integrationNames.ts`). The composition root (`data/services.ts`, `AppLayer`, `app/`) wires
  each integration's service by name. Still named directly, until a descriptor can say it: the
  balance read (`everhour_days`, whether Everhour is connected) with its screens' wording, the
  task screens' Linear keys and connection (`GetLinearKeys`, `createsTasks`), and the table names in
  `data/schema.ts` and the migrations.
- `integrations/everhour/`: `EverhourSync.ts` is the service and the order of a sync; each part
  has a module over a shared `context.ts` and the queries in `store.ts`: `timers.ts` (Everhour's
  timer follows linday's and the other way round), `corrections.ts` (linday's changes sent in
  whole minutes, lost answers, refused days), `pull.ts` (totals read back, history), `links.ts`
  (which task books to which), `timeOffSync.ts`, `connection.ts`, `views.ts` (status, attention),
  `descriptor.ts`, `historyImport.ts`. The pure rules are in `plan.ts`, `pullPlan.ts` and `importPlan.ts`, the API in
  `EverhourApi.ts`.
  Their tests sit beside them over the fake Everhour in `testing.ts`. `integrations/linear/` has
  the same shape in fewer files (`LinearSync.ts`, `plan.ts`, `descriptor.ts`).
- `apps/web/src/io`: the screens' queries and commands over those services (see "Effect UI").

- A task's `presence`: `listed` tasks are the user's list (backlog, carried over until done);
  `booked` tasks hold an integration's time on work outside that list and show only on days with
  time (never in the backlog, never carried, shown as done with "Booked in Everhour", the name from
  the descriptor that owns pulled time). Linear
  decides what is listed: every sync lists linked issues in scope and books open ones out of it
  (`linear/plan.ts`). For Everhour time on an issue linday has no task for, the pull asks Linear
  through `IssueFollower` to take the issue in by its key as a booked task (`LinearSync.follow`);
  Everhour tasks without a key, or issues Linear lacks, get a booked task under Everhour's name
  (`everhour:<id>`), which hands its link over once Linear has the issue. A booked task gets only the day's Everhour
  time linday holds nowhere else (`outsideShares`), so time a task booked before it moved to another
  Everhour task never shows twice.

- The Everhour history import (`historyImport.ts`, Settings > Everhour > History): Everhour's days before linday had
  any time of its own (and before the pull's 14 days) become entries on the clock, laid out by `importPlan.ts` from the
  schedule's usual start, task after task, around the usual break; what would cross midnight stays on the day as a
  duration. A preview writes nothing; the import writes a month at a time (`importMonth`, one transaction, `toTheEnd`),
  matching tasks as the pull does. Its entries are Everhour's (`everhour:import:<import>:...`, source `integration`), so
  nothing is sent back and the pull leaves them alone. `everhour_imports` and `everhour_import_made` (0012) let Undo take
  an import back with `ClearWorkedDay` and the booked tasks and task choices it made that have nothing else; a restored
  backup or starting clean forgets the imports.

- Linear's issue states (`linear/plan.ts`): a task is done when its issue is completed, canceled or a
  duplicate, or reaches its team's hand-off state or a later started one; such issues are not taken
  in. Automatic: the last `started` state of a team with two or more, none in a team with one. Per
  team the user picks automatic, none or a started state (`handOff` in the connection's settings
  JSON; a pick whose state is gone counts as automatic). While Linear is connected the user creates
  no task: `decide` refuses `CreateTask` from the user (`TasksFromIntegration`, `Ownership.newTasks`
  from a connected descriptor with `ownsNewTasks`); integrations still create theirs, and tasks that
  exist stay the user's. An issue's estimate becomes the task's time estimate only where the user
  says what a point is worth in a team (`pointMinutes` in the settings JSON, "One point is" in the
  card, `lib/linearPoints.ts`): on a listed task that is not done it fills an empty estimate and
  follows the issue from then on, and an estimate the user changed or took away stays theirs. The
  link's snapshot keeps the minutes the sync set last (`estimateMinutes`), which is how the two are
  told apart.
  `LinearApi` tells a wrong key (401), a key without access (403) and a rate
  limit (429, `Retry-After` or 5 minutes, during which `LinearSync` asks nothing) apart; a failed
  fetch changes nothing.

- The overtime balance: `balance.ts` in `@linday/shared` counts each day from the start
  (`BalanceStart`: a first day and the balance before it) up to yesterday as worked less target,
  plus dated `BalanceCorrection`s (payouts, caps); today joins at midnight. With Everhour connected,
  its day total (`everhour_days`, written by the pull and by `readHistory` for older months) counts
  over linday's own time. `lib/balance.ts` groups the days and finds the days before linday knows
  the time; screens: Review (Days | Balance, opening on the days; the balance's links go to
  `AppRoute.Balance`, which shows Review with the balance), the chip on Today, the line above Week,
  Settings.

- Time off on screen: `lib/timeOff.ts` says a day's time off in words (`dayOffOn`), shown with
  `TimeOffChip` / `TimeOffBadge` (grey on purpose: neither done nor a problem) and the
  `time-off-hatch` pattern, the same for every source. The user enters theirs in the Time off card
  in Settings (`TimeOffCard`, `TimeOffForm`, `lib/timeOffForm.ts`) or with "Day off" on a day the
  balance points out. While Everhour is connected it is the source: the card offers no form (the
  same day would count twice) and only lists earlier entries to delete. The Everhour sync reads it
  about hourly, and at once on "Sync now" (`integrations/everhour/timeOffSync.ts`; parsing in
  `timeOff.ts`: Everhour answers with the whole team's, only the user's own rows are read; a read
  that fails changes nothing).

- Markdown: a Linear issue's description is Markdown and only read, so the task page draws it with
  `Markdown` (`ui/Markdown.ts`): Effect's own parser and views (`effect/ui/html/MarkdownParser`,
  lenient, so HTML and what it does not know stay text) over `parseDescription` (`lib/markdown.ts`),
  which leaves no picture in the document (a link under its description instead: the window loads
  no remote image) and no link but `http` and `https` ones (`safeHref`). The user's own description
  stays plain text in a field that grows with it.

- `apps/web/src/components/CommandPalette.ts`: the command palette (⌘K, or C for a new task),
  mounted once by `App`. What it computes from typed text (ranking, durations, days) is pure and
  lives in `lib/palette.ts` and `lib/paletteState.ts`, its rows are data (`model/paletteRows.ts`);
  it writes only through `RunCommands`, `CreateTask` and `AddTimeEntry`.

- `apps/web/src/components/BacklogFilterBar.ts`: the backlog's search field ("/") and the one
  button holding its sort, grouping and filters, mounted by the backlog list and the drawer, which
  show the same view (the root's `backlogView`). What a view shows is pure and lives in
  `lib/backlogView.ts`. A drop is judged against the tasks shown (`board/drop.ts`), never against
  the whole backlog.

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

## Effect UI

The web app is an Effect UI app: components declared with Schemas (props, Model, messages, events)
and pure `init`, `update` and `view`; side effects are Commands, Subscriptions and queries run by
the runtime. Effect UI (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) ships inside `effect`
(`4.2.0`).

- Layout of `apps/web/src`: `main.ts` (mounts `App` with the path router), `app/` (root component,
  `routes.ts`, `clock.ts`, root Subscriptions in `sync.ts`), `pages/` (one per route),
  `components/`, `ui/` (styled primitives over ui-kit: `Button`, `DialogContent`, `MenuContent`,
  `PopoverContent`, `Icon`, `Placeholder`, ...), `io/` (queries and commands), `model/` (what
  several components derive from query results: the palette's rows, the continue offer, the
  balance), `board/` (pure drop routing), `lib/` (pure).
- A shape is written once, as a Schema next to what makes it (a data service's result in
  `data/Reads.ts` or the integration's service, a form or state in its `lib/` module), with its
  type derived: `export type X = typeof X.Type`. Models, props and Query or Command results use
  that Schema; never restate a shape as a second Schema or interface.
- Reads: one `Query.StreamService` per read in `io/`, built with
  `liveRead(tables, (args) => reads.x(args))`, which re-reads after a write to a listed table. A
  query a Command patches optimistically (`GetBoard`) uses `liveReadAcrossPatch`, whose stream,
  reopened once the Command succeeds, takes the read made after the write instead of reading
  again. Read only what is shown (a count, the days from today), and gate a query's args on the
  Model when only an open popup needs it. A component declares it in `queries` and reads it with
  `AsyncResult.match`; `onChange` turns a new result into a message.
- Writes: one `Command.Service` per write in `io/` (`RunCommand`, `RunCommands`, `CreateTask`, ...).
  The runtime ends a Command with the component that issued it (a popover, a dialog, a page),
  so a write is safe at its root: every transaction runs through `writeTransaction`
  (`data/transaction.ts`), which cannot be interrupted and so commits and invalidates even when
  its issuer goes. Several steps are one `executeAll` (with ids made up front), never a chain of
  `execute`s or of messages; a rule that needs the database, such as reusing a label by name, is a
  command in `decide` (`AddLabelByName`). An integration operation that talks to the network and
  then writes runs through `toTheEnd` in its service, so any Command calling it is safe too. A
  Command issued in the same `update` that removes its component never starts, so issue a write
  from a component that stays (the palette's body closes only once its writes are done).
  `Router.push` is the exception: in the routed app the runtime starts navigation before the
  closing component goes (`palette.spec` covers it; recheck after a snapshot upgrade).
  Refusals come back as `CommandRejected`; map them with `Command.match` where issued.
- Optimistic board moves: `MoveOnBoard` patches `GetBoard` with `projectBoard`
  (`lib/boardProjection.ts`, the same `decide`) until the saved board replaces it, at the time the
  page last read (`now`).
- Provide a component's queries and commands in its own file
  (`export const X = XNoDeps.pipe(Component.provide([...layers]))`); tests use `XNoDeps`.
- The time: a component declares `now: { query: GetNow, args }` (`app/clock.ts`) and reads it like
  any query (`loaded("now", ms)` in tests). Its args are a `Tick` (`lib/tick.ts`) saying when what
  is shown changes: an elapsed time each second in its first minute, then on its whole minutes
  (`elapsedSince`), `EVERY_MINUTE`, or a wait (`from`, `until`) such as the 3 hours before the
  long-running banner; `undefined` when nothing shown depends on it. Watchers of one `Tick` share
  one timer. Only a write that needs the exact time reads it once with `ReadClock`.
- Drag and drop: a component with drop targets keeps a `DragState` (`lib/dragState.ts`): the list lit,
  the slot read from `dragover`, where `DropGap` (`ui/DropGap.ts`) opens, and its own dragged task,
  faded with `.drag-source` (late, so the browser's drag image shows it unfaded). Items are spaced by
  their own padding, so no point between two of them falls through to the list. After a drop the gap
  holds, still, until the list shows the move (`droppedOnGap`), since only `MoveOnBoard` is optimistic.
- Shortcuts (`HtmlSubscription.shortcuts`, the palette's C) stay quiet while document events
  report `modal`: the kit's dialogs and menus hold it themselves, `PopoverContent` and a question
  drawn on the page hold it with the `HoldModal` mount (`ui/holdModal.ts`). Never ask the DOM.
- Classes: `.class(a, cond && b)` only joins; where one class must override another of the same
  kind, write `.class(cn(a, cond && b))` (`lib/utils.ts`, tailwind-merge).
- Types: a view helper returning several children is `View.Children<Msg, never>`, one child
  `View.Content<Msg, never>`. `View.Children<Msg>` defaults its requirement to `any`, which fails
  far away, in `main.ts`. Keep components that wrap ui-kit menus small and pass data as props, or
  the compiler gives up ("type instantiation is excessively deep").
- Upgrade the snapshot deliberately: set the same new SHA in all three URLs (two in
  `apps/web/package.json`, one in the root's `overrides`, without which Bun looks for ui-kit's peer
  `@effect/ui` on npm), `bun install`, read what changed in `AGENTS.md`, then run every suite
  (`check`, `test`, `test:e2e`, `test:e2e:desktop`).

## Desktop

`apps/desktop` is the macOS app: the window shows the web build, and a menu bar item shows the
running timer. The web app stays the whole app; the desktop shell adds only native features.

- The packaged app serves the web build from `app://linday` (`protocol.handle` on a standard,
  secure scheme), a fixed origin, so the OPFS database persists across releases. Never change the
  scheme or host: users would lose their data. Development loads the Vite server instead
  (`LINDAY_DEV_URL`, ignored by a packaged app), with its own data directory ("Linday Dev").
- `security.ts` holds what the window may do: the Content-Security-Policy sent with every file of
  `app://linday` (and by `vite preview`, so the browser suite runs under it too), which requests the
  protocol handler serves, and the dev URL. The app's own files only, WebAssembly, inline style
  attributes (Effect UI writes `.style(...)` as one) and the API origins in `API_ORIGINS`: a new
  integration's server goes there. Every permission request is denied and `<webview>` is blocked.
- The renderer is sandboxed. The preload (`preload.ts`) exposes `window.lindayDesktop`, typed in
  `apps/web/src/lib/desktop.ts`; the web app checks for it and runs without it in a browser.
  `DesktopSync` reports the running timer and the task to continue after a pause, and pauses the
  timer or starts that task again on request; the main process validates every IPC payload with
  `Schema`.
- Closing the window hides it: the renderer holds the database and keeps the menu bar current.
  The app quits from the menu bar or with ⌘Q. A single instance lock keeps a second launch from
  opening the database twice.
- The main process and preload are bundled with `bun build` (`scripts/build-main.ts`, no runtime
  `node_modules`), so electron-builder packs only `dist/` and `resources/`. Code only the Electron
  tests need sits behind the build constant `LINDAY_TEST_HOOKS`, `true` only in the test build
  (`build:test`, `package:test`, `LINDAY_TEST_BUILD=1`); a normal build drops it.
  `scripts/check-bundle.ts` (run by `package` and `release`) fails if `dist/` holds any test code
  (`releaseChecks.ts`).
- One version: `version` in `apps/desktop/package.json`. Electron reads it (`app.getVersion()`),
  Vite puts it in the web build (Settings shows it), and a release is tagged `v<version>`.
- Never change `productName` ("Linday"): the data directory and the Keychain item holding the key
  for stored API keys ("Linday Safe Storage") are named after it, not after `appId`.
- Updates (`updater.ts`, rules in `updates.ts`): electron-updater reads GitHub Releases, only in a
  packaged app with a feed that is signed with a Developer ID (`updatePolicy`), at launch and every
  4 hours, downloads in the background and installs at the next quit. The window shows
  `UpdateNotice` with "Restart now", which goes through the normal quit; the app never restarts
  on its own.
- Releases (`.github/workflows/release.yml`, on a tag `v<version>`): `scripts/release-check.ts`
  refuses a wrong tag, missing secrets and test variables; the Electron suite runs against a
  packaged test build; `bun run release` builds without test hooks, signs and notarises; the dmg,
  zip and `latest-mac.yml` go to a draft GitHub Release. The packaged app ships `LICENSE` and
  `THIRD_PARTY_NOTICES.txt`, written at build time by `scripts/notices.ts` from the runtime
  `dependencies` of the workspaces and theirs.
- Automatic backups (`backups.ts`): the window sends what to write over IPC, the main process
  writes it into `<userData>/backups` (temp name, then rename) and keeps the last 14 of each kind:
  the day's JSON export (`linday-<day>.json`, once a day, `app/backup.ts`) and the database file
  before migrations run (`linday-before-upgrade-<day>-from-<id>.sqlite`, `data/openDatabase.ts`,
  integration secrets removed). Neither holds a secret. Settings shows the last one; restoring is
  the usual import, which reads a `.sqlite` copy through the migrations (`data/databaseFile.ts`).
  `e2e/upgrade.spec.ts` covers it with a second web build that has one more migration
  (`build:e2e-upgrade`, `VITE_LINDAY_E2E_UPGRADE=1`, which resolves `data/testMigrations.ts` to
  `testMigrations.e2e.ts`; served with `LINDAY_E2E_RENDERER` by the test build).
- The tray formats with the zone of the moment; the renderer reloads when the system's zone
  changes (`app/zone.ts`), so module-level `zoneMakeLocal()` values are read again.

## Storage

Never write to a database brought in with `SqliteClient#import`: wa-sqlite's `deserialize`
passes its 64-bit sizes wrongly, so a write that grows it overruns the shared wasm heap. Open
bytes with `openImage` (`data/databaseImage.ts`), which only reads the import and copies it by SQL
into a fresh in-memory database.

**SQLite in the browser** via `effect/sql` and `@effect/sql-sqlite-wasm`: wa-sqlite in a dedicated
worker, stored in OPFS (offline-first, local-only). Queries run directly from the frontend, with no
REST API layer. Every command invalidates the tables it
wrote once, after its transaction commits, which refreshes the queries reading them (row hooks
are off). OPFS allows one open connection, so the app runs in one tab at a time. A worker that cannot
open the files reports why (`workerProtocol.ts`), and `App` tells the load failures apart
(`lib/openFailure.ts`: open elsewhere, storage, newer data, failed migration, failed copy before
it, damaged file) with Retry and, on desktop, "Show data folder"; never a reset. When only the copy
before an update failed, the screen also offers "Update without a copy" after the user types
"update": the request waits in session storage for the reload, and the next launch reads and
removes it (`data/launchRequest.ts`, `SkipCopyBeforeUpdate`), so it holds for that launch only. Opening refuses a
database whose migrations are newer than this release knows, before any write (`DatabaseNewer`).
A backup imports in any time zone: its days are checked against every UTC offset in use
(`findBackupViolations`); commands keep the strict check in the current zone. Unit tests run the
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
| Unit    | `bun run test`     | `packages/shared/src/**/*.test.ts` (rules in `decide`), `apps/web/src/**/*.test.ts` and `apps/desktop/src/**/*.test.ts` with `bun:test`: pure logic, data services through `runTest` from `src/data/testing.ts`, and components (below) |
| Browser | `bun run test:e2e` | `apps/web/e2e/*.spec.ts` with Playwright against the production build |
| Desktop | `bun run test:e2e:desktop` | `apps/desktop/e2e/*.spec.ts` with Playwright's Electron support against the built app; only for what the browser suite cannot reach (menu bar, window lifecycle, `app://` storage) |

Component tests sit next to the component and run under `bun:test`, each body in
`Effect.runPromise(Effect.scoped(...))`:

- `*.story.test.ts` (`Story.make`): messages in, Model, pending Commands and emitted events out;
  give every query a result (`loaded`) and resolve every Command (`resolve`) before the next step.
- `*.scene.test.ts` (`HtmlScene.make`): the rendered view, driven by role and label
  (`HtmlLocator`): `click`, `type`, `drop`, document keys.
- `*.play.test.ts` (`HtmlPlay.make` over `testLayer()` and `TestHost.layer()`): the real services
  on the in-memory database, e.g. counting statements with `countStatements`.

Where a test goes: a rule or a screen's behaviour goes into a Story or Scene, and how components
work with the real services into a Play (write few: a Story or Scene fails closer to the cause).
A browser test is only for what needs a real browser: one journey per feature ending in a reload
(the OPFS database), native drag and drop, real files, navigation in the production build. The
browser suite also stays the check after an Effect UI snapshot upgrade, since it uses none of its
APIs.

Browser tests:

- Cover one realistic user journey and end with an independent check, such as a reload proving
  the data was saved. Its failures (a refused write, a wrong value) go into Scenes and Plays,
  unless only a real browser shows them.
- Import `test` and `expect` from `apps/web/e2e/fixtures`: a test fails if the page throws or logs
  a console error.
- Every test starts in a fresh browser context with an empty database, so it creates the data it
  asserts on.
- Wait for the state you need (Playwright's auto-waiting `expect`), never for time.
- Install the browser once with `bunx playwright install chromium` in `apps/web`. Set
  `E2E_BASE_URL` to run against an already running app instead of a fresh build.
- Electron tests import from `apps/desktop/e2e/fixtures` and start the app with `launchDesktop()`
  (again for a restart; the data directory stays). They need the test build: `test:e2e` builds
  it. Set `E2E_PACKAGED_APP` to the executable in `release-test/mac-arm64/Linday.app` (built by
  `bun run --cwd apps/desktop package:test`) to test a packaged build.
