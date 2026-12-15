# Troubleshooting

Start with **Block output** for the failing block: the error, the command and the log
usually say what happened.

## Starting the app

**"Port 4317 is already in use"**
Another copy of the server is running, or another program uses the port. Close the other
copy, or start with a different port: `$env:PORT = 4400; node server.js` in
PowerShell, or `PORT=4400 node server.js` in bash.

**The page does not load**
Check that the terminal running `node server.js` is still open and shows the address.
Use `http://localhost:4317`, not the machine's network name: other host names are refused.

**The page says "Save failed — retrying"**
The server stopped. Start it again; the editor saves by itself once it is back.

## Gemini CLI

**Engine shows "Mock engine" but I want real runs**
Open the engine button. If **CLI** is "not found", install Gemini CLI or set its path. If
**Auth** is "none detected", set up authentication. See
[Settings and authentication](10-settings-and-authentication.md). You can also force
**Engine: Gemini CLI**.

**"Gemini CLI exited with code 41"**
Not authenticated. Add `GEMINI_API_KEY` (or the Vertex AI variables) in Settings, or run
`gemini` once in a terminal and sign in with a company Code Assist account.

**"A personal Google account is signed in"**
Google ended Gemini CLI access for personal accounts on 18 June 2026, so that sign-in is
ignored. See [Settings and authentication](10-settings-and-authentication.md#authentication).

**The agent says it cannot write files or run commands**
Headless runs refuse anything that would ask for confirmation. Set the block's
**Approval mode** to `auto_edit` (files) or `yolo` (files and commands), or list the tools under **Tool policy →
Always allow** (for example `write_file`, `replace`, `run_shell_command`).

**An MCP server's tools are refused or missing**
- The same confirmation rule applies: add `"trust": true` to the server's config, or allow
  `mcp_<server>_*` in the tool policy.
- Servers you configured in Gemini CLI itself are listed under **Detected in your Gemini
  environment**: check that the server is ticked on the block.
- Library MCP servers need the **Isolated** workspace on that block.
- Check the server's JSON in the library, and that its command runs on this machine.
- Avoid underscores in the server name.

**"MCP servers, max turns and settings.json overrides … need the Isolated workspace"**
The block is in **Project directory** mode. Switch it to **Isolated** and attach the
project through the workflow's project directory, or move those settings into the
project's own `.gemini/settings.json`.

**The agent does not use my sub-agent**
Delegation is the model's decision, guided by the sub-agent's **description**. Make the
description say when to use it, or force it by starting the prompt with `@name`.

**The agent does not see my project's files**
New blocks run in a private folder and see a project only when you attach it. Click the
empty canvas and pick the project in **Project directory** (or choose **Custom path…**), or
add the folder under the block's **Extra directories**.

**"This block runs in your home folder, whose .gemini folder holds your personal Gemini settings"**
The block has library sub-agents or skills ticked while it runs in your home folder. The
studio does not write them into `~/.gemini`. Choose a project directory for the workflow,
or switch the block to **Isolated**.

**A skill, sub-agent, MCP server or extension I installed is not listed**
Press **↻ Rescan** in the block's **Sub-agents, skills, MCP** section. Project-level items
appear only when the block's folder is that project. Skills need a `SKILL.md` in their own
folder; sub-agents are `.md` files in an `agents` folder.

## Assistant

**The assistant answers "[MOCK — no model was called]"**
Gemini CLI is missing or not signed in. Fix it in Settings (engine button), then ask again.

**The assistant says it cannot save the workflow**
Its approval mode in Settings is `plan` (read-only). Use `auto_edit` or `yolo`.

**An answer ends with "Interrupted"**
The server stopped while it was writing. Send the message again.

**The assistant created a workflow but I don't see it**
A message with an **Open** button appears when it is saved. It is also in the workflow
list at the top.

**A block times out**
Raise **Timeout (s)** on the block (agents default to 7200 seconds = 2 hours, shell
commands to 1800 = 30 minutes).

**"Turn limit exceeded" (code 53)**
Raise or clear **Max turns**.

## Placeholders and inputs

**A placeholder appears literally in the output, like `{{Reserch}}`**
The name matches nothing. Check the spelling against the block's name, and look at the
warning in the block's log.

**`{{Block name}}` is empty**
That block has not finished when this one runs, or was skipped. Wire it into this block
(then `{{in.name}}` also works).

**The same text appears twice in a prompt**
The prompt uses both `{{input}}` and `{{in.name}}` for the same connection. Untick
**in {{input}}** for that connection, or remove one of the placeholders.

**`.json.field` gives nothing**
The block's output is not parseable JSON, or the path is wrong. Open that block's output.
Ask the agent to "reply with JSON only".

## Flow

**A block is "skipped"**
Either it is on the Condition branch that was not taken, or a block before it failed.
Hover or open the block: a failed upstream is mentioned.

**"That connection would create a loop"**
Connections cannot go backwards. To repeat steps for many items, use a
[For each](03-blocks.md#for-each) block.

**"The workflow this block points to no longer exists"**
A Workflow or For each block refers to a deleted workflow. Select the block and choose
another.

**"Nesting limit reached (8 levels)"**
A workflow is calling itself (directly or through others) without stopping. Add a
Condition so nested runs take a different path. See
[the recipe](06-recipes.md#variation-feed-the-items-back-into-the-same-workflow).

**For each found the wrong number of items**
Open the For each block's output and the output of the block before it. Choose an explicit
**Split the list by** mode instead of Auto, and check **Maximum items** (extra items are
dropped with a warning in the log).

**For each split the mock text**
With the Mock engine, an agent's output is placeholder text. Feed the For each block a
real list for testing, for instance from an Input block's default value.

## Runs

**Blocks stay "queued"**
The limit on agents running at once is reached. They start as others finish. Raise **Max
parallel agents** in Settings if your machine and quota allow.

**A run shows "interrupted"**
The server stopped while it was running. Start it again; the run itself cannot be resumed.

**I cannot stop a run from the Runs tab**
Runs started with `node cli.js` execute in that terminal's process. Stop them there with
`Ctrl+C`.

**Two runs interfered with each other**
Overlapping runs of the same workflow share each block's private folder and stored
session. Avoid overlap for workflows that edit files there or use **Resume**.

## Schedules

**A schedule did not fire**
- The server must be running at that time.
- The schedule must be enabled (ticked) and show a **Next run**.
- With "Skip this time", it does not start while its previous run is still going.
- Times use this computer's clock and time zone.

**A schedule fired but the run failed**
Open **Schedules → View last**, or hover the red status for the error.

## Getting more detail

- **Preview command & files** on an agent block shows the exact command, environment and
  generated files.
- To reproduce a block by hand, `cd` to the working directory shown in the preview and run
  the shown `gemini` command, typing or piping the prompt.
- The run's full record is `data/runs/<run id>.json`.
