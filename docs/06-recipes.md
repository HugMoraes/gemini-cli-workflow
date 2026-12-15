# Recipes

Worked examples for common shapes. Block names are in **bold**; arrows are connections.

## Several agents in parallel, one coordinator

**Input** → **Agent A**, **Agent B**, **Agent C** → **Coordinator** → **Output**

- Wire Input to all three agents. They start together.
- Wire all three into Coordinator. It waits for all of them.
- In Coordinator's prompt, `{{input}}` contains the three answers, each under a
  `### name` heading. Or place them individually with `{{in.Agent A}}` and so on.

This is the shipped **Example: parallel review**.

## Use one workflow inside another

You have workflow **A** that takes a user id and returns that user's details. Workflow
**B** receives a task, works out the user id, and needs A's result.

In **B**:

**Input** → **Find user id** (agent) → **Get details** (Workflow block) → **Answer** (agent) → **Output**

1. **Find user id**: prompt "From this task, reply with only the user id: `{{input}}`".
2. **Get details**: a **Workflow** block. *Workflow to run* = A. *Input to send* = `{{input}}`
   (the id the previous agent produced).
3. **Answer**: wire both **Input** and **Get details** into it, name the connections
   `task` and `user`, and write:

```
Task: {{in.task}}

User record:
{{in.user}}

Carry out the task for this user.
```

A runs as its own nested run each time. Open it from **Get details → Block output**.
Improve A later and B picks up the change automatically.

To pass extra values, use *Variables to send*, for example `format=json`; inside A read
them with `{{vars.format}}` or an Input block whose *Variable key* is `format`.

## One run per task from a list

Goal: fetch the open tasks from a task manager, then handle each task with the same steps.

The clean way is **two workflows**: one that handles a single task, and one that lists the
tasks and hands them out.

### Workflow 1: "Handle one task"

**Input** → **Do the task** (agent) → **Output**

Its input is one task. Test it on its own by typing a task into the Input box.

### Workflow 2: "All open tasks"

**Input** → **List tasks** (agent) → **Each task** (For each) → **Summary** (agent) → **Output**

1. **List tasks**: an agent with the MCP server or tools needed to read your task
   manager. End the prompt with something like:

```
Reply with only a JSON array, one object per open task:
[{ "id": "...", "title": "...", "description": "..." }]
```

2. **Each task**: a **For each** block.
   - *Workflow to run* = Handle one task
   - *Split the list by* = Auto (it finds the JSON array)
   - *At a time* = how many tasks to work on together
   - *Input for each item* = the text below

```
Task {{item.id}}: {{item.title}}

{{item.description}}
```

3. **Summary** receives every task's result, in order, and can report on them.

Each task becomes its own run of "Handle one task", visible in the **Runs** tab (tick
**Show nested runs**) and from **Each task → Block output**.

If your lister produces plain text instead, a list like this splits by lines with no
further setup:

```
- Fix the login bug
- Write the release notes
- Update dependencies
```

The shipped **Example: one run per task** and **Example: handle one task** show this
arrangement.

### Variation: feed the items back into the same workflow

If you really want one workflow whose items re-enter it, choose **This workflow (calls
itself)** in the For each block. Every item then starts the whole workflow again, so it
must be able to tell "I received a single task" from "I should list the tasks", or it
would list them again in every item run.

Use a variable and a Condition:

**Input** → **Is this one task?** (Condition) → true: **Do the task** → **Output**
→ false: **List tasks** → **Each task** (For each, this workflow)

- **Is this one task?**: *Text to test* = `{{vars.mode}}`, *Test* = equals, *Value* = `item`.
- **Each task**: *Variables to send* = `mode=item`.

The first run has no `mode`, so it lists tasks. Each item run has `mode=item`, so it does
the task. Nesting is capped at 8 levels as a safety net.

### Variation: start the runs and do not wait

Untick **Wait for the item runs to finish**. The block outputs the started run ids and
the workflow continues at once. Use this when item runs are long and nothing downstream
needs their results.

## Let a model choose the path

**Input** → **Classify** (agent) → **Is it a bug?** (Condition)
→ true: **Bug handler** → false: **Other handler**

- **Classify**: "Is this a bug report? Answer with exactly YES or NO. `{{input}}`"
- **Is it a bug?**: *contains* `YES`.
- In the handlers use `{{workflow.input}}` to get the original text (their `{{input}}` is
  the classifier's YES / NO).

Both branches may lead into the same later block; it runs with whichever branch happened.

## Give an agent the original request and another agent's work

See the example in [Inputs and placeholders](04-inputs-and-placeholders.md#named-inputs-in-name).
In short: wire both into the block, name the connections, and place `{{in.request}}` and
`{{in.draft}}` where you want them.

## Use the output of a command

**Shell command** (`git diff --staged`) → **Write commit message** (agent) → **Output**

The command's output becomes `{{input}}` of the agent. A Shell command block with nothing
wired in starts immediately, so no Input block is needed.

To send model output *to* a command, wire the agent into a Shell command; the text arrives
on the command's standard input:

**Agent** → **Shell command** (`clip` on Windows, `pbcopy` on macOS)

## Save every result to a dated file

In the **Output** block set *Write to file* to:

```
reports/{{date}}-{{run.id}}.md
```

Relative paths are placed in the workflow's project directory, or in `data/outputs`.

## Run something every morning

Open **Schedules**, add one: *Every day at* 08:00, pick the workflow, type its input. See
[Schedules](08-schedules.md).

## An agent that remembers previous runs

On the agent block set **Conversation** to **Resume**. Each run continues the same Gemini
session, so you can send "what changed since last time?" every day. Use
**Forget stored session** to start over.
