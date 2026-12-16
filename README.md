# Gemini CLI Workflow Studio

![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)
![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![No build step](https://img.shields.io/badge/build%20step-none-blue)
![Pull requests welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A local web app for building workflows out of blocks, where each agent block is one
headless [Gemini CLI](https://github.com/google-gemini/gemini-cli) run with its own prompt,
context, tools, sub-agents, skills and MCP servers. Blocks that do not depend on each other
run in parallel; their outputs flow along the connections into the next blocks.

It needs no dependencies: the server uses only the Node.js standard library and the browser
side is plain HTML and JavaScript. The only external program is Gemini CLI itself.

## Read this first

> [!IMPORTANT]
> **Google has discontinued Gemini CLI for personal accounts.** It is listed on
> [Killed by Google](https://killedbygoogle.com/) as "Google Gemini (CLI and Code Assist)",
> 2025–2026, and Google points users to Antigravity CLI instead. This tool is only useful if
> you still have access to Gemini CLI through a company contract, a paid API key or Vertex AI.

### Who can still use Gemini CLI

| Access | Works? | Details |
| --- | --- | --- |
| Personal Google account: free, AI Pro or AI Ultra | **No** | Ended on 18 June 2026. [**Login with Google** no longer works][individuals] for these accounts |
| Company account with Gemini Code Assist Standard or Enterprise | **Yes, while the subscription lasts** | [Access is unchanged][announcement], but [new subscriptions ended on 9 October 2026][sunset]. Annual plans renew until 31 January 2027 and monthly plans until 31 December 2027 |
| Paid Gemini API key, or Gemini Enterprise Agent Platform (Vertex AI) key | **Yes** | [Still accepted][announcement], according to Google's announcement |
| None of these | **Mock engine only** | You can open the studio and build workflows, but no model answers |

Checked in December 2026. Google may change these dates, so follow the links before relying
on them.

[announcement]: https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
[individuals]: https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals?hl=en
[sunset]: https://docs.cloud.google.com/gemini/docs/codeassist/sunset

### Why this project exists

This tool was vibe coded in three days, with [Claude Code](https://claude.com/claude-code)
writing the code, to automate processes inside a company. It is shared for people in the same
situation: their company has a contract with Google, and Gemini CLI is the only AI agent they
have access to at work.

What that means for you:

- It is a practical tool, not a product. There is no roadmap and no promise of support.
- It has no automated test suite. Try your workflows on files you can afford to lose before
  trusting them with real work.
- You can use, copy, change and share it for any purpose, including at work, under the
  [MIT license](LICENSE). [Contributions](#contributing) are welcome.

## Contents

- [Read this first](#read-this-first)
- [Screenshots](#screenshots)
- [Features](#features)
- [Getting started](#getting-started)
- [Triggering a saved workflow](#triggering-a-saved-workflow)
- [Documentation](#documentation)
- [Project layout](#project-layout)
- [Contributing](#contributing)
- [License](#license)

## Screenshots

These show the example workflows that come with the studio, running on the mock engine, so the
answers are simulated. The interface follows your system's light or dark mode.

**Parallel agents.** Three reviewers read the same proposal at the same time, and a coordinator
combines their findings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/editor-dark.png">
  <img src="docs/images/editor-light.png" alt="The editor with the parallel review example: an input block feeds three reviewer agents, then a coordinator and a report. The selected agent shows its prompt on the right and its output at the bottom.">
</picture>

**One run per task.** A For each block splits a list and starts a separate run for each item,
two at a time here.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/for-each-dark.png">
  <img src="docs/images/for-each-light.png" alt="A run in progress: the For each block has finished 1 of 4 tasks, and the bottom panel lists the run started for each task.">
</picture>

**Schedules.** Workflows can start by themselves at a set time, at an interval or from a cron
expression.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/schedules-dark.png">
  <img src="docs/images/schedules-light.png" alt="The Schedules window with three schedules: one on weekdays at 08:30, one from a cron expression and one paused.">
</picture>

## Features

- **Block editor** with eight block types: Input, Gemini agent, Merge, Condition,
  Workflow (run another workflow as a block), For each (run a workflow once per list
  item), Shell command, Output.
- **Per-agent isolation**: each Gemini agent block has its own prompt, `GEMINI.md`
  context, sub-agents, skills, MCP servers, tool policy and conversation memory.
- **Named inputs**: every connection into a block can be used on its own as `{{in.name}}`,
  besides the merged `{{input}}`.
- **Concurrent runs** with a run manager: start a workflow again while it is running,
  watch any run, stop any run.
- **Schedules**: every N minutes/hours/days, daily, on weekdays, or by cron expression.
- **Triggers**: terminal (`node cli.js run …`) and a local HTTP API.
- **Real-time saving** to plain JSON files; open tabs update live.
- **Mock engine** to test wiring without calling a model (used automatically when Gemini
  CLI is missing or not authenticated).
- **Gemini assistant**: a floating, minimizable chat with several conversations that knows
  the studio, reads these docs and creates or changes workflows. It uses your normal Gemini
  environment plus three skills of its own.
- **Detected Gemini environment**: project folders, skills, sub-agents, MCP servers and
  extensions you already have are found automatically and can be switched off per block.
- **Resizable, collapsible panels** and a **guided tutorial** you can replay.

## Getting started

### 1. Requirements

- [Node.js](https://nodejs.org/) 20 or newer.
- Gemini CLI with [an account that still works](#who-can-still-use-gemini-cli), to call real
  models. Without it the studio still runs, on the mock engine.

```sh
npm install -g @google/gemini-cli              # for the whole machine, or
npm install --no-save @google/gemini-cli       # only for this folder
```

The app looks for Gemini CLI in this order: the path set in **Settings**, then
`./node_modules/@google/gemini-cli`, then `gemini` on your `PATH`.

Authentication is whatever Gemini CLI already uses on the machine: a company Google sign-in,
`GEMINI_API_KEY`, or the Vertex AI variables. You can also add those variables under
**Settings → Environment for Gemini CLI**. A sign-in with an `@gmail.com` account is ignored
and Settings shows a warning, because Google no longer accepts it; see
[Settings and authentication](docs/10-settings-and-authentication.md#authentication).

### 2. Start the studio

From the project folder:

```sh
node server.js
```

Then open <http://localhost:4317>. To use another port, set `PORT`:

```powershell
$env:PORT = 4400; node server.js    # PowerShell
```

```sh
PORT=4400 node server.js            # bash
```

### 3. Know the defaults

New agent blocks run in a private folder of their own, with approval mode `auto_edit`: they
may edit files but not run shell commands. To let an agent work on real files, choose the
workflow's project directory.

> [!WARNING]
> Approval mode `yolo` lets an agent run any command without asking. Use it only on blocks
> that need it, in a folder you chose on purpose.

Other defaults: 2-hour timeout for agent blocks, 30 minutes for shell blocks, sandbox off,
nothing denied in the tool policy.

The server listens on `127.0.0.1` only and rejects requests from other sites, because it can
start processes on your machine.

## Triggering a saved workflow

From a terminal (the server does not need to be running):

```sh
node cli.js list
node cli.js run "Example: parallel review" --input "text to review"
Get-Content notes.txt | node cli.js run wf_example --json    # PowerShell
cat notes.txt | node cli.js run wf_example --json            # bash
```

Over HTTP, with the server running:

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:4317/api/workflows/wf_example/run?wait=1" `
  -ContentType "application/json" -Body (@{ input = "text" } | ConvertTo-Json)
```

```sh
curl -X POST "http://localhost:4317/api/workflows/wf_example/run?wait=1" \
  -H "Content-Type: application/json" -d '{"input":"text"}'
```

See [Triggers and API](docs/09-triggers-and-api.md) for the full reference.

## Documentation

The full documentation is in [`docs/`](docs/) and inside the app under **? Docs**:

| Page | Covers |
| --- | --- |
| [Getting started](docs/01-getting-started.md) | Starting the app, the screen, a first run |
| [Concepts](docs/02-concepts.md) | Workflows, blocks, connections, runs, engine |
| [Blocks](docs/03-blocks.md) | Every block type and setting |
| [Inputs and placeholders](docs/04-inputs-and-placeholders.md) | `{{input}}`, `{{in.name}}`, JSON fields |
| [Gemini CLI features](docs/05-gemini-cli-features.md) | How block settings map to Gemini CLI |
| [Recipes](docs/06-recipes.md) | Worked examples, including one run per task from a list |
| [Runs](docs/07-runs.md) | Concurrent runs, the Runs tab, stopping, limits |
| [Schedules](docs/08-schedules.md) | Timetables and cron |
| [Triggers and API](docs/09-triggers-and-api.md) | `cli.js` and the HTTP API reference |
| [Settings and authentication](docs/10-settings-and-authentication.md) | Gemini CLI detection, auth, mock engine |
| [Files and architecture](docs/11-files-and-architecture.md) | Data files, code layout, internals |
| [Troubleshooting](docs/12-troubleshooting.md) | Common problems |
| [Assistant](docs/13-assistant.md) | The built-in Gemini chat |
| [Interface](docs/14-interface.md) | Panels, tutorial, folder chooser, detected environment |

## Project layout

```
server.js          HTTP API, static files, live events, scheduler
cli.js             run workflows from a terminal
lib/store.js       JSON persistence (workflows, runs, settings, schedules)
lib/gemini.js      locate Gemini CLI, build files/flags/env per block, parse stream-json
lib/engine.js      run executor: parallel blocks, placeholders, nested runs
lib/processes.js   start and stop child processes
lib/scheduler.js   schedules
lib/seed.js        example workflows created on first start
lib/environment.js detection of the user's Gemini environment
lib/assistant.js   assistant conversations
tools/studio.js    command-line data tool (used by the assistant)
assistant/         the assistant's instructions and skills
public/            the editor (index.html, app.js, docs.js, panels.js, assistant.js, tour.js, style.css)
docs/              documentation (Markdown, also shown in the app) and the README screenshots
data/              workflows, schedules, run history, block workspaces, settings (not in Git)
```

[Files and architecture](docs/11-files-and-architecture.md) explains how a run executes and
how an agent block calls Gemini CLI. Read it before changing anything in `lib/`.

## Contributing

Bug reports, fixes, documentation and new features are all welcome.

### Reporting a bug or suggesting a feature

Search the existing issues first, then open a new one. For a bug, include:

- what you did, what you expected and what happened instead;
- your operating system, `node --version` and `gemini --version`;
- whether the engine button said **Mock engine** or Gemini;
- the block's log from the **Block output** tab, if a block failed.

> [!CAUTION]
> Remove API keys and private text before posting. `data/settings.json` can hold keys, and
> files in `data/runs/` contain prompts, outputs and folder paths from your machine. If you
> found a security problem, do not describe it in a public issue; contact the maintainer
> privately.

For a large change, open an issue before writing the code, so the approach can be agreed on
first.

### Setting up

1. Fork the repository and clone your fork.
2. Create a branch from `main`: `git switch -c fix/short-description`.
3. Start the studio with a separate data folder, so that testing does not touch your own
   workflows. Git ignores everything in `data/`.

```powershell
$env:GCW_DATA_DIR = "data/_test"; node server.js    # PowerShell
```

```sh
GCW_DATA_DIR=data/_test node server.js              # bash
```

There is nothing to install or build. Restart the server after changing `server.js` or
`lib/`; changes in `public/` and `docs/` only need a browser refresh.

### Code standards

- **No runtime dependencies and no build step.** Use Node.js built-in modules on the server
  and plain DOM APIs in the browser. A change that needs a package should be discussed in an
  issue first.
- **Node.js 20** is the oldest supported version. Do not use newer APIs.
- **CommonJS** (`require` / `module.exports`), with `'use strict';` at the top of every file.
- **Formatting**: 2-space indentation, single quotes, semicolons, LF line endings. Match the
  file you are editing, and do not reformat lines you are not changing.
- **Comments** explain why, not what. Start each new file with a short comment saying what it
  is responsible for.
- **Language**: code, comments, interface text and documentation are in English.
- **Keep it cross-platform.** Build paths with `path.join`, and do not assume a particular
  shell.
- **The app's own JSON data** (workflows, runs, settings, schedules, conversations) is read and
  written through the helpers in `lib/store.js`, which write atomically.

Because the server can start processes, these rules protect the user's machine:

- Keep the server bound to `127.0.0.1`, and keep the `Host` and `Origin` checks.
- Never insert block output into a shell command. It reaches the command through standard
  input only.
- Never put workflow, model or user text into `innerHTML`. Use the `h()` helper or
  `textContent`.
- Start programs with `spawnTree` from `lib/processes.js`, so that stopping a run also stops
  whatever they started.
- Never log or return the values of environment variables saved in Settings.

### Adding a block type

A block type is registered in several places, and all of them need the new type:

- [ ] `lib/engine.js`: a `case` in `exec()`
- [ ] `public/app.js`: `TYPES`, `DEFAULTS` and an inspector branch
- [ ] `public/style.css`: a colour, for light and dark mode
- [ ] `tools/studio.js`: `TYPES`, `DEFAULTS` and `SCHEMA`
- [ ] `assistant/skills/workflow-builder/SKILL.md`: the block table
- [ ] `docs/03-blocks.md`: what it does and its settings

### Checking your change

There is no automated test suite yet, so check these by hand before opening a pull request:

1. Every file still parses:

   ```powershell
   Get-ChildItem cli.js, server.js, lib/*.js, public/*.js, tools/*.js | ForEach-Object { node --check $_.FullName }
   ```

   ```sh
   for f in cli.js server.js lib/*.js public/*.js tools/*.js; do node --check "$f"; done
   ```

2. The example workflows finish on the mock engine, which calls no model. Run
   these with `GCW_DATA_DIR` set as above:

   ```sh
   node cli.js run "Example: parallel review" --input "test" --engine mock
   node cli.js run "Example: one run per task" --input "- one task" --engine mock
   ```

3. For interface changes, the editor works in light and dark mode with no errors in the
   browser console.
4. For changes in `lib/gemini.js`, at least one run works with the real Gemini CLI.
5. For changes in `lib/processes.js`, cancelling a Shell block stops its command on Windows
   and on Linux or macOS.

### Commits

Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/)
format, in English and in the imperative:

```
feat: add a delay block
fix: stop child runs when the parent is cancelled
docs: explain cron weekdays
```

Common types are `feat`, `fix`, `docs`, `refactor`, `style`, `test` and `chore`. Keep each
commit to one logical change.

Git ignores `data/`, because workflows and settings can hold API keys and private text. Do not
force-add files from it. Example workflows belong in `lib/seed.js`.

### Opening a pull request

- Keep it to one topic. Two small pull requests are easier to review than one large one.
- Say what changed, why, and how you checked it. Link the issue, for example `Closes #12`.
- Add a screenshot or short recording for interface changes.
- Update the pages in `docs/` that describe the behaviour you changed.

A maintainer reviews every pull request and may ask for changes before merging. Please be
respectful and constructive in issues and reviews.

## License

[MIT](LICENSE) © 2026 HugMoraes. You may use, copy, modify, distribute and sell this software
for any purpose, as long as you keep the copyright notice. It comes with no warranty.
Contributions are accepted under the same license.

This is an independent project. It is not affiliated with or endorsed by Google. Gemini is a
trademark of Google LLC. Gemini CLI is a separate program with its own license (Apache 2.0).
