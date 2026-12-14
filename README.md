# Linday - Every day is a cycle

A Mac app for getting better at estimating your work. Estimate a task, track
the time, and see how the two compare. It started as a side project and became
the tool I plan my work week with.

![A day's chart: tracked time against estimates](docs/review.png)

Inspired by Linear's cycles, with one difference: a cycle lasts a day.

Violet is tracked time, green is estimated progress. Green steps up when a task
finishes early and goes flat once an estimate runs out, where the tracked line
turns orange. Below it, the timeline and task rows show where the day went.

- **Plan and track**: a list for today, a backlog, one running timer, a menu bar item
- **Estimates**: tracked time against what you estimated, per task and per day
- **Balance**: overtime against your work schedule, with time off taken into account
- **Linear** (optional): your assigned issues become the task list
- **Everhour** (optional): time is booked there and read back, including time off
- **Local**: data stays on your Mac, with a daily backup (network traffic goes only to Linear and Everhour when connected, and to GitHub Releases for update checks in signed builds)

## Balance over time

Set your work schedule and Linday tracks whether you are ahead or short on
hours, with vacation and sick days subtracted from your target.

![Balance over time](docs/balance.png)

## Install

Download the latest `.dmg` from [Releases](https://github.com/andreasrueb/linday/releases).
Apple silicon only. The app updates itself.

## Run from source

You need [Bun](https://bun.sh) 1.3.11 or later and Node 22.12 or later
(or [devenv](https://devenv.sh), which provides both).

```sh
bun install
bun run demo          # the app with invented sample data, in a Chromium window
bun run dev           # the web app in Vite
bun run dev:desktop   # the Mac app against the Vite server
bun run test          # unit tests
```

`bun run demo` needs Playwright's Chromium once: `cd apps/web && bunx playwright install chromium`.

## License

[MIT](LICENSE)
