# Contributing to linday

Thanks for helping. Issues and pull requests are welcome; for a larger change,
open an issue first so we can agree on the approach.

## Set up

The development environment is managed with [devenv](https://devenv.sh) (Nix).
It provides Bun and Node; nothing else needs to be installed globally.

```sh
devenv shell          # or let direnv activate it when you enter the folder
bun install
bun run dev           # the web app in Vite
bun run dev:desktop   # the macOS app (Electron) against the Vite server
```

The desktop app is built for Apple Silicon Macs only. The web build runs in
any recent Chromium and is what the tests use.

## Tests

| Command                    | What it runs                                                   |
| -------------------------- | -------------------------------------------------------------- |
| `bun run check`            | TypeScript and the Effect language service                     |
| `bun run test`             | Unit, component (Story, Scene, Play) and data service tests    |
| `bun run test:e2e`         | Browser tests with Playwright against the production build     |
| `bun run test:e2e:desktop` | Electron tests against the built app (macOS)                   |
| `bun run package:desktop`  | An unsigned `.dmg` and `.zip` in `apps/desktop/release`        |

Install Playwright's browser once with `bunx playwright install chromium` in
`apps/web`. CI runs all of these on every pull request.

How to test is written down in the "Testing" section of [CLAUDE.md](CLAUDE.md)
and applies to every change: list how the behaviour can fail before writing
it, make each test catch a named bug (break the code once and see it fail),
and use the cheapest suite that can catch it. The rest of CLAUDE.md describes
the architecture and its rules (Effect 4, Effect UI, the command and `decide`
model); read the parts your change touches.

## Database migrations

Users keep their data in the app across releases, so the schema only ever
moves forward:

- A schema change is a new file in `apps/web/src/data/migrations/`, numbered
  after the last one and listed in `apps/web/src/data/migrations.ts`.
- Never edit a migration that has shipped in a release.
- Test the new migration against data written under the previous schema.
- Before migrations run, the desktop app saves a copy of the database, and it
  refuses to open data written by a newer release.

## Pull requests

- Branch from `master`; keep a pull request to one change.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org)
  (`feat:`, `fix:`, `chore:`, ...), in plain English.
- `bun run check` and `bun run test` pass locally; say in the description
  which other suites you ran.

## Releases

The version lives in `apps/desktop/package.json`. Pushing the tag
`v<version>` builds, signs and notarises the app and uploads it to a draft
GitHub Release (`.github/workflows/release.yml`), which a maintainer
publishes.

By contributing you agree that your contribution is licensed under the
[MIT License](LICENSE).
