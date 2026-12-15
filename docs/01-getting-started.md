# Getting started

Gemini CLI Workflow Studio is a local web app for building workflows out of blocks. Each
**Gemini agent** block is one headless Gemini CLI run with its own prompt, context and
tools. Blocks are wired together so the output of one becomes the input of the next, and
blocks that do not depend on each other run in parallel.

Everything runs on your computer. The app has no dependencies beyond Node.js; the only
external program it uses is Gemini CLI.

## Start the studio

From the project folder:

```
node server.js
```

Then open `http://localhost:4317` in a browser. To use another port, set `PORT`:

```
$env:PORT = 4400; node server.js        # PowerShell
PORT=4400 node server.js                # bash
```

The server only accepts connections from this computer. Keep it running while you edit,
and for as long as you want [schedules](08-schedules.md) to fire.

## The screen

| Area | What it is for |
| --- | --- |
| Top bar | Pick, create, duplicate or delete a workflow. Schedules, Assistant, Docs, Tutorial, the engine status button, and **Run**. |
| Blocks (left) | The block types. Click one, or drag it onto the canvas. |
| Canvas (middle) | Your workflow. Drag blocks to arrange them, drag from a block's right dot to another block to connect them. |
| Inspector (right) | Settings of whatever is selected: a block, a connection, or (with nothing selected) the workflow and its library. |
| Dock (bottom) | **Run** (input and result), **Block output** (what one block did), **Runs** (every run, live and past), **Trigger** (commands to start the workflow from outside). |

Canvas controls: scroll to zoom, drag the background to pan, `Del` removes the selection,
`Esc` deselects. **Fit** brings everything into view.

The panels can be resized and hidden by dragging or clicking their edges; see
[Interface](14-interface.md).

## The tutorial and the assistant

The first time you open the studio, a short **guided tour** highlights each part of the
screen and explains it. Skip it or step through it; the **Tutorial** button replays it.

**✦ Assistant** opens a floating chat with Gemini that knows the studio. Ask it how
something works, or describe a workflow and let it build it. See [Assistant](13-assistant.md).

## Your first run

1. Open **Example: parallel review** from the workflow list.
2. Type something in **Input** in the dock.
3. Press **▶ Run**.

Each block lights up while it runs. The three reviewers run at the same time, then the
Coordinator receives all three outputs. Select a block and open **Block output** to see its
text, the command it ran, and its log.

> If the engine button at the top right says **Mock engine**, no model is being called:
> each agent returns placeholder text that echoes its prompt. That is the default when
> Gemini CLI is missing or not signed in. See [Settings and authentication](10-settings-and-authentication.md).

## Build a workflow in five steps

1. Press **New**. You get an Input block wired to one Gemini agent.
2. Select the agent and write its **Prompt**. `{{input}}` stands for whatever is wired into it.
3. Add more blocks from the left and connect them.
4. Press **Run** to test. Fix, run again.
5. Use it from outside: see the **Trigger** tab, or add a [schedule](08-schedules.md).

There is no Save button. Every change is written to disk within half a second; the label
next to the workflow name shows **Saved** or **Saving…**.

## Defaults worth knowing

New Gemini agent blocks start with:

- **Approval mode `auto_edit`**: the agent may read and edit files, but shell commands are
  refused. Choose `yolo` on a block that has to run commands.
- **Workspace: Isolated**: the agent runs in a private folder of its own. To let it work on
  real files, set the workflow's **Project directory** (click the empty canvas).
- **Timeout 2 hours**, sandbox off, nothing denied in the tool policy.

Shell command blocks time out after 30 minutes.

## Where to go next

- [Concepts](02-concepts.md): how workflows, blocks, connections and runs fit together.
- [Blocks](03-blocks.md): every block type and every setting.
- [Inputs and placeholders](04-inputs-and-placeholders.md): using each input separately.
- [Recipes](06-recipes.md): worked examples, including "one run per task from a list".
