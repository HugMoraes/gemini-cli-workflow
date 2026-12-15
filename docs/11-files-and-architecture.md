# Files and architecture

For anyone who wants to back up, move, inspect or change the project.

## Project layout

```
server.js          HTTP API, static files, live events, starts the scheduler
cli.js             run workflows from a terminal
lib/store.js       reading and writing JSON files (workflows, runs, settings, schedules)
lib/gemini.js      finds Gemini CLI, turns a block into files + flags, runs it, parses its output
lib/engine.js      executes runs: ordering, parallelism, placeholders, every block type
lib/processes.js   starts and stops child processes, including the ones they start
lib/scheduler.js   schedules and their timing rules
lib/seed.js        creates the example workflows on first start
lib/environment.js reads the Gemini environment: known project folders, skills, sub-agents, MCP servers, extensions
lib/assistant.js   the assistant's conversations and Gemini CLI sessions
tools/studio.js    command-line access to workflows and runs (used by the assistant)
assistant/         the assistant's GEMINI.md and its own skills
public/            the editor: index.html, app.js (editor), docs.js (docs viewer),
                   panels.js (resizable panels), assistant.js (chat window), tour.js (tutorial), style.css
docs/              these pages (Markdown)
data/              everything you create (below)
```

There is no build step and no dependency to install for the app itself. The server uses
only Node.js built-in modules; the browser code is plain JavaScript.

## Your data

Everything is under `data/` (or the folder named by `GCW_DATA_DIR`). Git ignores that folder,
so your workflows and keys stay out of commits.

| Path | Contents |
| --- | --- |
| `data/workflows/<id>.json` | One file per workflow |
| `data/schedules.json` | All schedules |
| `data/settings.json` | App settings, including environment values such as API keys |
| `data/runs/<run id>.json` | One file per run (the newest 500 are kept) |
| `data/workspaces/<workflow id>/<block id>/` | Each agent block's private folder |
| `data/outputs/` | Files written by Output blocks with a relative path, when the workflow has no project directory |
| `data/seed.json` | Remembers which example workflows were already created |
| `data/assistant/` | Assistant conversations and its Gemini CLI working folder |

Browser-only preferences (panel sizes, the assistant window's position, whether the
tutorial was seen, the last input per workflow) are kept in the browser's local storage.

To back up or move your work, copy `data/workflows` and `data/schedules.json`. Runs and
workspaces can be regenerated. Treat `data/settings.json` as a secret if it holds keys.

### A block's private folder

```
data/workspaces/<workflow>/<block>/
  ws/                       the folder Gemini CLI runs in (isolated mode)
    GEMINI.md               the block's Context
    .gemini/settings.json   MCP servers, max turns, overrides
    .gemini/agents/*.md     ticked sub-agents
    .gemini/skills/*/SKILL.md   ticked skills
  policy.generated.toml     Tool policy
  system.md                 System prompt override
  session.json              session id for "Resume"
```

These files are brought up to date before each real (non-mock) run. Files an agent creates
inside `ws/` stay there between runs.

## The workflow file

```
{
  "id": "wf_example",
  "name": "Example: parallel review",
  "description": "",
  "defaults": { "cwd": "" },
  "library": { "subagents": [], "skills": [], "mcpServers": [] },
  "nodes": [
    { "id": "n_in", "type": "input", "name": "Input", "x": 40, "y": 220, "config": {} }
  ],
  "edges": [
    { "id": "e1", "from": "n_in", "fromPort": "out", "to": "n_sec", "alias": "request", "include": true }
  ],
  "rev": 12, "createdAt": "...", "updatedAt": "..."
}
```

| Part | Notes |
| --- | --- |
| `defaults.cwd` | The project directory |
| `nodes[].type` | `input`, `agent`, `merge`, `condition`, `workflow`, `foreach`, `shell`, `output` |
| `nodes[].config` | The block's settings, as edited in the inspector |
| `edges[].fromPort` | `out`, or `true` / `false` for a Condition |
| `edges[].alias` | The input's name (optional) |
| `edges[].include` | `false` leaves it out of `{{input}}` |
| `rev` | Increases with every save |

You can edit these files by hand or generate them with a script. The server notices the
change and open editors reload the workflow.

## How a run executes

1. The engine checks that the connections contain no loop.
2. Every block whose upstream blocks are all finished is launched. This check repeats
   whenever a block finishes.
3. For each launched block, its inputs are collected, placeholders are filled, and the
   block type's code runs.
4. Agent and Shell blocks first take a slot from a process-wide limiter (Max parallel agents).
5. Each change is emitted as an event. The server forwards events to browsers over
   Server-Sent Events.
6. When nothing is left, the result is assembled and the run is saved.

Workflow and For each blocks create further runs through the same code, linked to their
parent.

## How an agent block calls Gemini CLI

1. `buildInvocation` turns the block's settings into a plan: working folder, files to
   write, command-line flags, environment variables, and the prompt.
2. `materialize` writes the plan's files, removing files that no longer belong and leaving
   unchanged ones alone (so overlapping runs do not disturb each other).
3. The CLI is started with Node directly (`node …/gemini.js`), which avoids shell quoting
   problems, and the prompt is written to its standard input.
4. Its JSON event stream is read line by line and turned into output text, tool calls and
   log entries.

See [Gemini CLI features](05-gemini-cli-features.md) for the mapping of each setting.

## Security notes

- The server binds to `127.0.0.1` and checks the `Host` and `Origin` headers, so other
  machines and other web sites cannot call it.
- Shell command blocks run exactly the text you typed. Upstream output reaches them only
  through standard input.
- Agents can do whatever their approval mode and tool policy allow, in the folders you
  attach. New blocks start with `auto_edit` in a private folder; widen deliberately.
- API keys in Settings are stored unencrypted in `data/settings.json`.

## Changing the code

- A new block type needs: an entry in `TYPES` and `DEFAULTS` and an inspector branch in
  `public/app.js`, a colour in `public/style.css`, a `case` in `exec()` in
  `lib/engine.js`, `TYPES`, `DEFAULTS` and `SCHEMA` in `tools/studio.js`, and a row in
  `assistant/skills/workflow-builder/SKILL.md`.
- Start programs that may run for long with `spawnTree` from `lib/processes.js`, so that
  stopping a run also stops whatever they started.
- Restart `node server.js` after changing files in `lib/` or `server.js`. Changes in
  `public/` and `docs/` only need a browser refresh.
