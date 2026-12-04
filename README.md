# Linday - Every day is a cycle

A Mac app for getting better at estimating your work. Estimate a task, track
the time, and see how the two compare. It started as a side project and became
the tool I plan my work week with.

![A day's chart: tracked time against estimates](docs/review.png)

Inspired by Linear's cycles, with one difference: a cycle lasts a day.

The violet line is the time you tracked. The green line is your estimated
progress: it rises with the work until a task's estimate is used up, then stays
flat. Finishing a task early lifts it to the full estimate with a dashed green
step. While a task runs over, the tracked line turns orange, and the shaded gap
is how far off the day is.

In this day, a 4h task was done in 2h 30m, which puts the day 1h 30m ahead. The
next one looked like an hour and took 4h 15m: the green line goes flat at half
past twelve and the tracked time crosses it mid-afternoon. The strip under the
chart places each task and break on the clock, and the rows below name each task
with its estimate and what it took.

- **Plan and track**: a list for today, a backlog, one running timer, a menu bar item
- **Estimates**: tracked time against what you estimated, per task and per day
- **Balance**: overtime against your work schedule, with time off taken into account
- **Linear** (optional): your assigned issues become the task list
- **Everhour** (optional): time is booked there and read back, including time off
- **Local**: data stays on your Mac, with a daily backup

## Balance over time

Set your work schedule and Linday tracks how many hours you are ahead or short
across weeks, months, and years, with time off taken off your target.

![Balance over time](docs/balance.png)

## Install

Download the latest `.dmg` from [Releases](https://github.com/andreasrueb/linday/releases).
Apple silicon only. The app updates itself.
