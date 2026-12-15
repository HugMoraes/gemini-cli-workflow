# Schedules

A schedule starts a workflow automatically: every 10 minutes, every day at 08:00, every
Monday, or on a cron expression.

Open **⏱ Schedules** in the top bar.

> Schedules are run by the studio server. They fire only while `node server.js` is
> running, and they use this computer's clock and time zone. See
> [Keeping schedules alive](#keeping-schedules-alive).

## Creating a schedule

Press **+ New schedule**.

| Field | Meaning |
| --- | --- |
| Name | A label for you |
| Workflow | The workflow to start |
| Repeats | One of the four kinds below |
| Input | The text the workflow is started with. May be empty |
| Variables | `KEY=value` lines, read as `{{vars.KEY}}` |
| Engine | Use the setting, or force Gemini CLI or Mock |
| If the previous run is still going | **Skip this time** (default) or **Start another run anyway** |
| Enabled | Untick to pause without deleting |

### Kinds of repetition

| Kind | Example | Fires |
| --- | --- | --- |
| Every N minutes / hours / days | Every 10 minutes | 10 minutes after it is saved, then every 10 minutes. The shortest interval is 1 minute |
| Every day at a time | 08:00 | Each day at that time |
| On chosen weekdays at a time | Mon, Thu at 09:30 | On those days at that time |
| Cron expression | `*/15 9-17 * * 1-5` | Whenever the expression matches |

### Cron expressions

Five fields separated by spaces:

```
minute  hour  day-of-month  month  day-of-week
0-59    0-23  1-31          1-12   0-6 (0 or 7 = Sunday)
```

Each field accepts `*` (any), a number, a range `a-b`, a list `a,b,c`, and a step `*/n` or
`a-b/n`.

| Expression | Meaning |
| --- | --- |
| `0 9 * * 1-5` | 09:00, Monday to Friday |
| `*/15 9-17 * * 1-5` | Every 15 minutes from 09:00 to 17:45, Monday to Friday |
| `30 18 * * 5` | Fridays at 18:30 |
| `0 0 1 * *` | Midnight on the first day of every month |
| `0 */2 * * *` | Every two hours, on the hour |

When both day-of-month and day-of-week are restricted, the schedule fires when either
matches (standard cron behaviour). Month and weekday names are not supported; use numbers.

## The list

| Column | Meaning |
| --- | --- |
| On | Tick box to enable or pause |
| Repeats | The rule in words |
| Next run | When it will fire next |
| Last run | When it last fired and how that run ended. Hover a failed status for its error |
| Run now | Start it immediately, regardless of the overlap rule |
| View last | Open the last run on the canvas |

Scheduled runs appear in the **Runs** tab with "Started by: Schedule" and the schedule's name.

## Overlapping runs

If a run started by a schedule is still going when the schedule fires again:

- **Skip this time**: nothing is started; the schedule waits for its next time.
- **Start another run anyway**: a second run starts alongside the first.

Skipping is the safe choice for workflows that change files or use a resumed
conversation.

## What happens when the server is off

Nothing fires while the server is not running, and missed times are **not** made up
afterwards. When the server starts, each schedule continues from its next upcoming time.
(An "every N" schedule restarts its count from the moment the server starts.)

A run that was in progress when the server stopped is shown as `interrupted`.

## Keeping schedules alive

The server must be running for schedules to fire. Options:

- Leave a terminal open with `node server.js`.
- Start it at logon with Windows Task Scheduler: create a task with the action
  `node` and the argument `server.js`, "Start in" set to the project folder. On Linux use a
  systemd user service, and on macOS a launchd agent.

Alternatively, skip the built-in scheduler and let the operating system start single runs.
That needs no server at all:

```
node cli.js run "My workflow" --input "..."
```

Point Windows Task Scheduler or cron at that command. See
[Triggers and API](09-triggers-and-api.md).

## Deleting

Deleting a schedule does not affect runs it already started. Deleting a workflow deletes
its schedules.

Schedules are stored in `data/schedules.json`.
