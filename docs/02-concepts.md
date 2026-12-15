# Concepts

## Workflow

A workflow is a set of **blocks** joined by **connections**. It is stored as one JSON file,
`data/workflows/<id>.json`, and has:

- a **name** and description;
- an optional **project directory**: the folder your agents should work on;
- a **library** of sub-agents, skills and MCP servers that its agent blocks can use;
- its blocks and connections.

## Block

A block does one thing and produces one piece of text, its **output**. There are eight
kinds; see [Blocks](03-blocks.md).

| Block | In one line |
| --- | --- |
| Input | The text the run was started with |
| Gemini agent | A headless Gemini CLI run |
| Merge | Text assembled from a template |
| Condition | Chooses a `true` or `false` branch |
| Workflow | Runs another workflow and returns its result |
| For each | Splits a list and runs a workflow once per item |
| Shell command | Runs a program |
| Output | The workflow's final result |

## Connection

A connection carries the output of one block to another block. Inside the receiving
block, that text is available as a placeholder:

- `{{input}}` is everything wired in, merged;
- `{{in.name}}` is one specific connection.

See [Inputs and placeholders](04-inputs-and-placeholders.md).

Connections must flow one way: you cannot connect a block back to something that leads to
it. To repeat work, use a [For each](03-blocks.md#for-each) block.

## Run

Pressing **Run** (or triggering the workflow any other way) creates a **run**: one
execution of the workflow with one input. A run has an id such as
`r_20261113T101500_ab12`, a status, and the state of every block.

### How a run proceeds

1. Every block with nothing wired into it starts immediately.
2. A block starts as soon as **all** blocks wired into it have finished.
3. Blocks that are ready at the same time run **in parallel**.
4. The run ends when no block is left to run.

So three agents fed by the same Input block run side by side, and a fourth block fed by
all three waits for all of them.

### Block statuses

| Status | Meaning |
| --- | --- |
| pending | Waiting for upstream blocks |
| queued | Ready, waiting for a free slot (see the limit below) |
| running | Executing now |
| done | Finished successfully |
| error | Failed. Its message is shown on the block and in Block output |
| skipped | Not run: it sits on a Condition branch that was not taken, or something upstream failed |
| cancelled | The run was stopped |

### When something fails

If a block fails, every block downstream of it is **skipped** and the run ends with status
**error**. Blocks on other, unaffected paths still finish.

### The result of a run

- If the workflow has **Output** blocks, the result is their text (one block: its text;
  several: one `### name` section each).
- If it has none, the result is the output of the blocks that have nothing wired out of them.

### Run statuses

`running`, `done`, `error`, `cancelled`, and `interrupted` (the server stopped while the run
was in progress).

## Many runs at once

Runs are independent. You can press **Run** again while another run is going, a schedule
can fire while you are testing, and For each blocks start many runs. The **Runs** tab
lists them all and lets you open or stop any of them. See [Runs](07-runs.md).

To keep your machine and your quota under control there is one global limit: **Max
parallel agents** in Settings (default 4). At most that many Gemini agent and Shell
command blocks execute at the same time, counted across every run. Others wait as `queued`.

## Nested runs

A [Workflow](03-blocks.md#workflow) or [For each](03-blocks.md#for-each) block starts
other runs. Those are ordinary runs with a **parent**: you can open them from the parent
block's output, and stopping the parent stops them. Nesting is limited to 8 levels.

## Engine

The **engine** decides what a Gemini agent block actually does:

| Engine | Behaviour |
| --- | --- |
| Gemini CLI | Runs the real `gemini` command |
| Mock | Returns placeholder text that echoes the prompt. No model is called |
| Auto (default) | Gemini CLI when it is installed and authenticated, otherwise Mock |

Mock exists so you can check wiring, placeholders, branching, schedules and triggers
without spending quota. Every mock result is labelled as such.

## Saving and live updates

Every edit is saved automatically. If the same workflow is open in two tabs, or you edit
its JSON file by hand, the other views update on their own.
