# Linday

A Mac app for getting better at estimating your work. Estimate a task, track
the time, and see how the two compare. It started as a side project and became
the tool I plan my work week with.

![Balance](docs/balance.png)

- **Plan and track**: a list for today, a backlog, one running timer, a menu bar item
- **Estimates**: tracked time against what you estimated, per task and per day
- **Balance**: overtime against your work schedule, with time off taken into account
- **Linear** (optional): your assigned issues become the task list
- **Everhour** (optional): time is booked there and read back, including time off
- **Local**: data stays on your Mac, with a daily backup

## Every day is a cycle

Inspired by Linear's cycles, with one difference: a cycle lasts a day.

![A day's chart: tracked time against estimates](docs/review.png)

The violet line is the time you tracked. The orange line is the same day counted
in estimates: whenever you finish a task, it moves to what you estimated for it.
The gap between them is how far off your estimates were.

In this day, the first task was estimated at 4h and done in 2h 30m, which lifts
the orange line 1h 30m above the tracked time. The second looked like an hour and
took 4h 15m, which drops it by 3h 15m. By the end of the afternoon, 7h 10m are
tracked for 5h 25m of estimates. The dashed line is the average of recent days.

## Install

Download the latest `.dmg` from [Releases](https://github.com/andreasrueb/linday/releases).
Apple silicon only. The app updates itself.
