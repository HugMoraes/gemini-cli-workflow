# Triggers and API

A saved workflow can be started without opening the editor: from a terminal, over HTTP, or
on a [schedule](08-schedules.md). The **Trigger** tab in the dock shows ready-made
commands for the workflow you have open.

## Terminal: cli.js

`cli.js` runs a workflow inside its own process. The studio server does not need to be
running.

```
node cli.js list
node cli.js run <name or id> [options]
```

| Option | Meaning |
| --- | --- |
| `--input <text>` | The run's input |
| `--input-file <path>` | Read the input from a file |
| (piped text) | Used as the input when `--input` is not given |
| `--var KEY=value` | A run variable. Repeat for more |
| `--engine auto / gemini / mock` | Override the engine for this run |
| `--json` | Print `{ runId, status, engine, result, outputs, error }` instead of plain text |
| `--quiet` | Do not print progress |

Examples:

```
node cli.js run "Example: parallel review" --input "text to review"
Get-Content notes.txt | node cli.js run wf_example --json     # PowerShell
cat notes.txt | node cli.js run wf_example --json             # bash
node cli.js run wf_example --var language=English --engine mock
```

Progress is written to standard error and the result to standard output, so the result
can be piped or redirected. The exit code is `0` when the run succeeded, `1` when it
failed or was cancelled, and `2` for a usage error. `Ctrl+C` cancels the run.

Runs started this way are saved in `data/runs` like any other and show up in the Runs tab.
Because they execute in a different process, the studio cannot stop them, and they do not
count toward the studio's parallel-agent limit.

## HTTP

While the server is running it exposes a JSON API on `http://localhost:4317`.

> The server listens on `127.0.0.1` only, and rejects requests whose `Host` or `Origin`
> is not local. It is meant for scripts on this computer, not for the network.

### Start a run

```
POST /api/workflows/<name or id>/run
Content-Type: application/json

{ "input": "text", "vars": { "language": "English" }, "engine": "mock" }
```

All body fields are optional. The response is immediate:

```
{ "runId": "r_20261113T101500_ab12", "status": "running", "engine": "gemini" }
```

Add `?wait=1` to hold the request open until the run ends:

```
{ "runId": "...", "status": "done", "result": "...", "outputs": { "Report": "..." }, "error": null }
```

With `?wait=1` the HTTP status is 200 for a successful run and 500 otherwise. Closing the
connection early cancels the run.

PowerShell:

```
Invoke-RestMethod -Method Post -Uri "http://localhost:4317/api/workflows/wf_example/run?wait=1" -ContentType "application/json" -Body (@{ input = "text" } | ConvertTo-Json)
```

curl:

```
curl -X POST "http://localhost:4317/api/workflows/wf_example/run?wait=1" -H "Content-Type: application/json" -d "{\"input\":\"text\"}"
```

### Endpoints

Workflows:

| Method and path | Purpose |
| --- | --- |
| `GET /api/workflows` | List workflows (id, name, description, updatedAt, block count) |
| `POST /api/workflows` | Create a workflow from the JSON body |
| `GET /api/workflows/<name or id>` | The full workflow |
| `PUT /api/workflows/<id>` | Replace a workflow |
| `DELETE /api/workflows/<id>` | Delete it, with its block workspaces and schedules |
| `POST /api/workflows/<name or id>/run` | Start a run (above) |
| `GET /api/workflows/<id>/nodes/<block id>/preview` | The command, files and environment an agent block would use |
| `DELETE /api/workflows/<id>/nodes/<block id>/session` | Forget a block's stored session |

Runs:

| Method and path | Purpose |
| --- | --- |
| `GET /api/runs` | List runs. Query: `workflowId`, `children=1` (include nested runs), `limit` |
| `GET /api/runs/active` | Runs in progress in the server |
| `GET /api/runs/<run id>` | The full run: status, result, and every block's output, log and tool calls |
| `GET /api/runs/<run id>/events` | Live updates as Server-Sent Events |
| `POST /api/runs/<run id>/cancel` | Stop a run |
| `POST /api/runs/cancel-all` | Stop all running runs. Body `{ "workflowId": "..." }` limits it to one workflow |

Schedules:

| Method and path | Purpose |
| --- | --- |
| `GET /api/schedules` | List schedules |
| `POST /api/schedules` | Create one |
| `PUT /api/schedules/<id>` | Change one. Send only the fields to change, e.g. `{ "enabled": false }` |
| `DELETE /api/schedules/<id>` | Delete one |
| `POST /api/schedules/<id>/run` | Fire it now |

Schedule fields: `name`, `workflowId`, `kind` (`interval`, `daily`, `weekly`, `cron`),
`every` and `unit` (`minutes`, `hours`, `days`), `time` (`HH:MM`), `days` (numbers, 0 =
Sunday), `cron`, `input`, `vars` (text, `KEY=value` lines), `engine`, `overlap` (`skip`
or `allow`), `enabled`.

Other:

| Method and path | Purpose |
| --- | --- |
| `GET /api/status` | Whether Gemini CLI was found, its version, detected authentication, engine in use |
| `GET /api/settings`, `PUT /api/settings` | App settings. Environment values are returned masked |
| `GET /api/events` | Server-Sent Events for the whole app: workflow saved/deleted, run started/finished, schedules changed |
| `GET /api/docs` | These documentation pages |
| `GET /api/projects` | `{ default, known }`: Gemini's default folder and the folders known to Gemini CLI. `?check=<path>` adds `exists` |
| `GET /api/environment?dir=<folder>` | Detected sub-agents, skills, MCP servers and extensions for that folder |

Assistant:

| Method and path | Purpose |
| --- | --- |
| `GET /api/assistant/conversations` | List conversations |
| `POST /api/assistant/conversations` | Start a new one |
| `GET /api/assistant/conversations/<id>` | Messages of one conversation |
| `PATCH /api/assistant/conversations/<id>` | Rename: `{ "title": "..." }` |
| `DELETE /api/assistant/conversations/<id>` | Delete it and its Gemini session |
| `POST /api/assistant/conversations/<id>/messages` | Send `{ "text": "...", "context": { "workflowId": "..." } }`; the answer streams on the events endpoint |
| `POST /api/assistant/conversations/<id>/cancel` | Stop the current answer |
| `GET /api/assistant/conversations/<id>/events` | Server-Sent Events: `snapshot`, `message`, `chunk`, `tool`, `done`, `busy` |

## The data tool: tools/studio.js

The assistant changes workflows through this command; you can use it too. It needs no
running server.

| Command | Purpose |
| --- | --- |
| `node tools/studio.js list` | Workflows |
| `node tools/studio.js get <name or id>` | Summary and full JSON |
| `node tools/studio.js schema` | Every block type and setting |
| `node tools/studio.js validate <file.json | ->` | Check a workflow JSON |
| `node tools/studio.js save <file.json | -> [--dry-run]` | Check and save (creates it without an `id`, updates it with one). Blocks without a position are laid out automatically |
| `node tools/studio.js environment [folder]` | Detected skills, sub-agents, MCP servers, extensions |
| `node tools/studio.js projects` | Default and known project folders |
| `node tools/studio.js runs [workflow]` | Recent runs |
| `node tools/studio.js run-get <run id> [--full]` | One run, block by block |
| `node tools/studio.js run <workflow> [--input t] [--var k=v] [--engine mock]` | Run and wait |

Output is JSON. Exit code 1 means the command failed (`"ok": false` with `errors`).

Errors are returned as `{ "error": "message" }` with a 4xx or 5xx status.

### The run object

`GET /api/runs/<id>` returns:

| Field | Meaning |
| --- | --- |
| `id`, `workflowId`, `workflowName` | Identity |
| `status` | `running`, `done`, `error`, `cancelled` |
| `engine` | `gemini` or `mock` |
| `trigger` | `manual`, `api`, `cli`, `schedule`, `workflow`, `foreach` |
| `parentRunId`, `parentNodeId`, `depth` | Set for nested runs |
| `scheduleId`, `label` | The schedule that started it; a short description |
| `input`, `vars` | What it was started with |
| `startedAt`, `endedAt` | ISO timestamps |
| `result` | The final text |
| `outputs` | Final blocks by name |
| `error` | Combined error text when the run failed |
| `nodes` | By block id: `name`, `type`, `status`, `output`, `error`, `log`, `tools`, `children`, `startedAt`, `endedAt`, plus `command`, `model`, `sessionId`, `branch`, `items`, `file` where relevant |

### Live events for one run

`GET /api/runs/<id>/events` first sends `{ "type": "snapshot", "run": … }`, then:

| Event type | Carries |
| --- | --- |
| `node` | `nodeId` and `patch`: fields of that block that changed (status, timings, …) |
| `chunk` | `nodeId` and `text`: more output from a block |
| `log` | `nodeId` and `entry` |
| `tool` | `nodeId` and `tool`: a tool call started or finished |
| `child` | `nodeId` and `child`: a nested run started or finished |
| `run_end` | `status`, `result`, `error`; the stream then closes |

## From the operating system's scheduler

To run a workflow on a timetable without keeping the studio open, schedule this command
with Windows Task Scheduler (or cron), with the project folder as the working directory:

```
node cli.js run "My workflow" --input "..." --quiet
```
