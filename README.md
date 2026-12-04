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

In this day, the first task took the hour it was estimated at, so the lines run
together. The second was estimated at 1h and took 2h 30m, which drops the orange
line by 1h 30m. A third came in 30 minutes under and wins some of it back. By
mid-afternoon, 5h are tracked for 4h of estimates. The dashed line is the average
of recent days.

## Install

Download the latest `.dmg` from [Releases](https://github.com/andreasrueb/linday/releases).
Apple silicon only. The app updates itself.
