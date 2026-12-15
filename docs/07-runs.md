# Runs

A **run** is one execution of a workflow. This page covers starting runs, running several
at once, watching them, and stopping them.

## Starting a run

| How | Shown as "Started by" |
| --- | --- |
| The **▶ Run** button | Run button |
| A [schedule](08-schedules.md) | Schedule |
| `node cli.js run …` | Terminal |
| An HTTP request | HTTP |
| A Workflow block in another run | Workflow block |
| A For each block in another run | For each item |

The **Run** tab of the dock holds the input for runs you start with the button:

- **Input**: the text the Input block emits.
- **Variables**: `KEY=value` lines, read as `{{vars.KEY}}`.
- **Engine**: use the setting, or force Gemini CLI or Mock for this run.

The last input you used is remembered per workflow in your browser.

## Running the same workflow more than once

**Run** is always available. Press it again while a run is in progress and a second,
independent run starts. Nothing is shared between runs except:

- the global limit on agents running at the same time (below);
- each block's private workspace folder and, for blocks set to **Resume**, its stored
  session. Two overlapping runs of a workflow whose agents edit files in their private
  workspace, or resume a session, can interfere with each other.

## What you are looking at

The canvas and the Run and Block output tabs show **one run at a time**: the *viewed* run.

- Pressing **Run** switches the view to the new run.
- **View** in the Runs tab switches to any other run, live or finished, including runs of
  other workflows (the editor opens that workflow).
- The status text on the right of the dock tabs describes the viewed run.

The other runs keep going in the background.

## The Runs tab

Lists runs, newest first.

| Control | Meaning |
| --- | --- |
| **This workflow / All workflows** | Whose runs to list |
| **Show nested runs** | Also list runs started by Workflow and For each blocks (marked ↳) |
| **View** | Show that run on the canvas |
| **Stop** | Stop that run |
| **Stop all** | Stop every running run in the list's scope |

The list refreshes by itself whenever a run starts or ends. The row of the viewed run is
highlighted.

When anything is running, a **● N running** badge appears in the top bar. Click it to open
the Runs tab for all workflows.

## Stopping

- **■ Stop** in the top bar stops the viewed run.
- **Stop** on a row in the Runs tab stops that run.

Stopping a run ends its Gemini CLI and shell processes, marks unfinished blocks
`cancelled`, and stops any nested runs it started (except For each runs started with
"wait" turned off).

## Following one block

Select a block and open **Block output**:

| Item | Meaning |
| --- | --- |
| Status, time, model | Basic facts about this block in the viewed run |
| Error | Why it failed |
| Command | The `gemini` or shell command that ran |
| Runs started by this block | Nested runs, each with an **Open** button |
| Tool calls | Each tool the model used, with its arguments and whether it succeeded |
| Output | The block's text, streaming while it runs |
| Log | Warnings (for example unfilled placeholders) and the process's error output |

In a nested run, **↑ Open parent run** on the Run tab goes back up.

## Limits

| Limit | Value |
| --- | --- |
| Agent and Shell blocks executing at once, across all runs | **Max parallel agents** in Settings, default 4 |
| Output kept per block | 2 MB |
| Nesting of workflows calling workflows | 8 levels |
| Agent timeout | 7200 s (2 hours) unless set on the block |
| Shell timeout | 1800 s (30 minutes) unless set on the block |
| Stored runs | The newest 500; older ones are deleted |

Blocks waiting for a free slot show `queued`. Merge, Condition, Workflow, For each and
Output blocks do not use a slot.

## Where runs are stored

Each run is a JSON file, `data/runs/<run id>.json`, written when the run starts and again
when it ends. It contains the input, the result, and every block's output, log and tool
calls.

A run whose file still says `running` although the server is no longer executing it (the
server was stopped or crashed) is shown as **interrupted**.
