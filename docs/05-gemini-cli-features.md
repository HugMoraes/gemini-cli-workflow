# Gemini CLI features

A Gemini agent block is a thin layer over Gemini CLI. This page explains what each setting
becomes, so you can predict what the CLI will do. It is based on the documentation that
ships with Gemini CLI (in its `bundle/docs` folder).

To see the exact outcome for a block, press **Preview command & files** in its inspector.

## Headless mode

Each block runs:

```
gemini --output-format stream-json [flags]
```

with the prompt sent on standard input. Because standard input is not a terminal, the CLI
runs in headless mode: it processes the prompt, uses tools as allowed, prints its answer,
and exits. The app reads the stream of JSON events (`init`, `message`, `tool_use`,
`tool_result`, `error`, `result`) to show text and tool calls as they happen.

A headless run has nobody to ask. That drives the most important rule on this page.

## Approval mode and tool policy

| Approval mode | What tools may do |
| --- | --- |
| `auto_edit` (default for new blocks) | Read-only tools and file editing tools are allowed |
| `yolo` | Every tool is allowed, without asking |
| `default` | Read-only tools run. Anything that would ask for confirmation is refused |
| `plan` | Read-only planning mode |

With `yolo` an agent can change files and run commands anywhere in the folders it works
in, so choose that folder with care. Use `plan` for agents that only need to read.

For finer control, list tool names under **Tool policy** (empty by default). The app
writes a policy file and passes it with `--policy`:

- **Always allow** adds an `allow` rule (priority 100).
- **Always deny** adds a `deny` rule (priority 200). Denied tools are removed from the
  model's view entirely.

Useful names: `read_file`, `write_file`, `replace`, `run_shell_command`, `web_fetch`,
`google_web_search`, and `mcp_<server>_<tool>` or `mcp_<server>_*` for MCP tools.

## Workspace: where the block runs

Gemini CLI builds its context from the folder it runs in. That folder decides which
`GEMINI.md`, settings, sub-agents and skills it sees.

### Which folder: the project directory

Every workflow has a **project directory** (click the empty canvas to set it):

| Choice | Folder used |
| --- | --- |
| **Auto — Gemini default folder** (default) | Your home folder: where `gemini` starts when you open a new terminal |
| A folder known to Gemini CLI | Folders from Gemini CLI's project history (`~/.gemini/projects.json`) and trusted folders (`~/.gemini/trustedFolders.json`) that exist on this computer |
| **Custom path…** | Any folder you type. The editor warns if it does not exist |

Agent blocks in Project directory mode and Shell command blocks run there unless the block
names its own folder. Relative **Write to file** paths of Output blocks use it only when it
is set explicitly; with Auto they go to `data/outputs`.

> In Project directory mode with the Auto folder, an agent works in your home folder. For
> anything that edits files, pick the real project folder.

### Project directory

The CLI runs inside your folder and behaves as if you had typed `gemini` there: it uses
that project's `GEMINI.md`, `.gemini/settings.json`, agents and skills, plus everything
from your user folder (`~/.gemini`).

Things to know:

- **Context** is sent in front of the prompt inside a `<context>` block, so your project's
  `GEMINI.md` is not touched.
- Ticked **library sub-agents and skills** are written into that project's `.gemini`
  folder, and removed again on the next run after you untick them. In your home folder
  this is refused, because `~/.gemini` holds your personal Gemini settings.
- **Block-level MCP servers, Max turns and settings overrides are not available.** They
  would require changing the project's settings file, which the app never does. The block
  fails with a clear message if you set them. Use isolated mode, or put the settings in
  the project yourself.

### Isolated (default)

The CLI runs in a private folder: `data/workspaces/<workflow>/<block>/ws`. The app fills
that folder with exactly what you configured on the block:

| You set | The app writes |
| --- | --- |
| Context | `GEMINI.md` |
| Ticked library sub-agents | `.gemini/agents/<name>.md` |
| Ticked library skills | `.gemini/skills/<name>/SKILL.md` |
| Ticked library MCP servers, Max turns, settings overrides | `.gemini/settings.json` |
| (the project's own skills, sub-agents and MCP servers) | Copied in, unless switched off on the block |

Nothing from other blocks is visible, which is what gives each agent its own context. Your
user-level Gemini settings, skills and agents in `~/.gemini` still apply.

To let the agent work on real files, set the workflow's **Project directory** explicitly
(or the block's **Extra directories**). Those folders are attached with
`--include-directories`. With the Auto folder nothing is attached in isolated mode.

## Detected skills, sub-agents, MCP servers and extensions

The studio reads, without changing anything, what Gemini CLI would load for a block:

| Kind | Where it is found |
| --- | --- |
| Sub-agents | Built-in (`codebase_investigator`, `cli_help`, `generalist`), `~/.gemini/agents`, `<project>/.gemini/agents`, extensions' `agents/` |
| Skills | Built into Gemini CLI, `~/.gemini/skills`, `~/.agents/skills`, `<project>/.gemini/skills`, `<project>/.agents/skills`, extensions' `skills/` |
| MCP servers | `mcpServers` in `~/.gemini/settings.json`, `<project>/.gemini/settings.json`, and extensions |
| Extensions | `~/.gemini/extensions/*/gemini-extension.json` |

When names repeat, the project wins over the user folder, which wins over extensions and
built-ins, as in Gemini CLI.

All detected items are available to an agent block by default. Unticking one blocks it for
that block only:

| Unticked | How it is blocked |
| --- | --- |
| Skill | A policy rule denies `activate_skill` for that skill name |
| Sub-agent | A policy rule denies `invoke_agent` for that agent name |
| MCP server | `--allowed-mcp-server-names` lists only the servers that stay on |
| Extension | `--extensions` lists only the extensions that stay on (`none` when all are off) |

Nothing in `~/.gemini` or the project is modified.

In both modes the folder is marked trusted for that process with
`GEMINI_CLI_TRUST_WORKSPACE=true`, as the CLI requires for unattended runs.

## Context: GEMINI.md

`GEMINI.md` is loaded into every prompt of a session. Use it for standing instructions
("You are a security reviewer; cite the line each finding refers to") and background, and
keep the task itself in the Prompt.

The CLI also loads your personal `~/.gemini/GEMINI.md` in every block.

## System prompt override

Sets `GEMINI_SYSTEM_MD` to a file with your text. This **replaces** Gemini CLI's built-in
system prompt, including its guidance on using tools safely. Use it only when you need a
completely different persona; for ordinary instructions use Context.

## Conversation: fresh or resume

- **Fresh:** every run starts a new session with no memory.
- **Resume:** the app remembers the session id the block's last run reported and passes
  `--resume <id>` next time, so the model sees the earlier conversation.

Sessions belong to the folder the CLI ran in, so each block keeps its own. **Forget
stored session** makes the next run start fresh.

> Two runs of the same workflow going at the same moment would both resume the same
> session. For blocks that resume, avoid overlapping runs (for schedules, keep
> "Skip this time").

## Sub-agents

A sub-agent is a specialist the main agent can delegate to. It has its own system prompt,
its own tool list, and its own context window, so its work does not fill up the main
conversation.

Define sub-agents in the workflow **Library**:

| Field | Meaning |
| --- | --- |
| Name | Lowercase letters, digits, hyphens. Also the name of the tool the main agent calls |
| Description | How the main agent decides when to delegate. Say what it is good at and when to use it |
| System prompt | The sub-agent's instructions |
| Tools | One per line; empty inherits everything. Wildcards `*`, `mcp_*`, `mcp_<server>_*` |
| Model, Temperature | Optional overrides |
| Max turns, Timeout (min) | Limits before it must return (defaults 30 turns, 10 minutes) |

The main agent delegates when a task matches the description. To force it, begin the
prompt with `@name`.

Sub-agents cannot call other sub-agents. If you need a chain of specialists, make each one
its own block and wire them together.

Gemini CLI's built-in sub-agents (`codebase_investigator`, `cli_help`, `generalist`) are
available as usual.

## Skills

A skill is a set of instructions loaded only when needed. At the start of a session the
model sees just each skill's name and description; when a task matches, it calls
`activate_skill` and the full instructions are added.

Define skills in the **Library** with a name, a description (when to use it) and the
instructions.

Activating a skill normally asks for confirmation. When a block has skills ticked, the app
adds `activate_skill` to the block's allowed tools so it works unattended.

## MCP servers

An MCP server gives the model extra tools. Library entries hold the same JSON you would
put under one name in `mcpServers` in `settings.json`:

```
{ "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "$GITHUB_TOKEN" } }
```

| Key | Meaning |
| --- | --- |
| `command`, `args`, `env`, `cwd` | A local server started as a process |
| `url` | A server reached over SSE |
| `httpUrl` | A server reached over streamable HTTP |
| `headers` | HTTP headers for `url` / `httpUrl` |
| `timeout` | Request timeout in milliseconds |
| `trust` | `true` skips confirmation for all of this server's tools |
| `includeTools`, `excludeTools` | Limit which tools are exposed |

MCP tools are named `mcp_<server>_<tool>`. Avoid underscores in server names.

Remember the headless rule: outside `yolo`, MCP tools that would ask for
confirmation are refused unless the server has `"trust": true` or the tools are listed
under **Always allow**.

MCP servers you already configured in Gemini CLI are detected and available without
adding them to the library; see [Detected skills, sub-agents, MCP servers and
extensions](#detected-skills-sub-agents-mcp-servers-and-extensions). **Use only the library
MCP servers ticked here** passes `--allowed-mcp-server-names` with only those, hiding every
detected server.

## Other settings

| Setting | Becomes |
| --- | --- |
| Model | `--model` |
| Extra directories | `--include-directories` (repeated) |
| Extensions | `--extensions` (repeated) |
| Sandbox | `--sandbox` |
| Max turns | `model.maxSessionTurns` in the block's settings |
| settings.json overrides | Merged into the block's `.gemini/settings.json` |
| Environment variables | Set on the process |
| Extra CLI arguments | Appended to the command |

The overrides field is the way to reach CLI features that have no dedicated control here,
for example `{ "experimental": { "taskTracker": true } }`, hooks, or
`"tools": { "sandbox": "docker" }`.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | General error or API failure |
| 41 | Not authenticated |
| 42 | Invalid input |
| 53 | Turn limit exceeded |

A non-zero code fails the block; the message from the CLI is shown on it.
