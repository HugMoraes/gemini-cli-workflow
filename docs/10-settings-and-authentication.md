# Settings and authentication

Open settings with the engine button at the top right (it reads **Gemini CLI …** or
**Mock engine**).

## The status line

| Item | Meaning |
| --- | --- |
| CLI | Whether Gemini CLI was found, and its version |
| Auth | Which authentication the app could detect |
| Engine in use | What a run started now would use |

## Settings

| Setting | Meaning |
| --- | --- |
| Engine | **Auto**: Gemini CLI when it is installed and authenticated, otherwise Mock. Or force one |
| Gemini CLI path | Leave empty to auto-detect. Otherwise the `gemini` executable, its `gemini.js`, or the package folder |
| Default model | Used by agent blocks that do not set a model. Empty leaves the choice to the CLI |
| Max parallel agents | How many Gemini agent and Shell command blocks may execute at once, across all runs (1 to 32, default 4) |
| Assistant model | Model for the [assistant](13-assistant.md). Empty uses the default model |
| Assistant approval mode | `auto_edit` (default: edits plus the studio's data tool), `yolo` (everything, without asking), or `plan` (read-only, cannot save workflows) |
| Environment for Gemini CLI | `KEY=value` lines given to every Gemini CLI process |

Settings are stored in `data/settings.json`. Environment values are kept in that file in
plain text, are never sent back to the browser (they appear as `********`), and stay as
they are unless you type a new value.

## Finding Gemini CLI

The app looks in this order:

1. The path in Settings.
2. `node_modules/@google/gemini-cli` inside the project folder.
3. `gemini` on your `PATH`.

To install it:

```
npm install -g @google/gemini-cli
```

or only for this project:

```
npm install --no-save @google/gemini-cli
```

## Authentication

The app does not log in for you. It runs Gemini CLI, which uses whatever authentication is
already set up on the machine, plus any variables you add under **Environment for Gemini CLI**.

| Method | What to do |
| --- | --- |
| Company Google sign-in | For accounts with a Gemini Code Assist Standard or Enterprise license. Run `gemini` once in a terminal and sign in. The cached login is then used by headless runs. Some accounts also need `GOOGLE_CLOUD_PROJECT=...` in Settings |
| Gemini API key | Add `GEMINI_API_KEY=...` (from a paid project) in Settings. Keys are created at aistudio.google.com/app/apikey |
| Vertex AI | Add `GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT=...`, `GOOGLE_CLOUD_LOCATION=...`, and credentials (`GOOGLE_APPLICATION_CREDENTIALS=...` or `GOOGLE_API_KEY=...`) |

On a work machine where `gemini` already runs from the terminal, the first method is
normally already in place and nothing needs to be configured here.

**Personal accounts no longer work.** Google ended Gemini CLI access for personal accounts
(free, AI Pro and AI Ultra) on 18 June 2026. See
[Google's page about it](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals?hl=en).

If the signed-in address ends in `@gmail.com`, the app ignores that sign-in, so **Auto** stays
on the mock engine and Settings shows a warning. If that account does have a company license,
set `GOOGLE_CLOUD_PROJECT` or set **Engine** to **Gemini CLI**. A personal account with any
other address cannot be recognised, and its runs fail with Gemini CLI's own error.

"Auth: none detected" means none of the signs the app checks for were found (the variables
above, or a cached sign-in file). If you authenticate some other way, set **Engine** to
**Gemini CLI** to skip the check.

## The mock engine

With the Mock engine, an agent block does not call a model. It outputs:

```
[MOCK OUTPUT — no model was called]
Block "Name" would send this N-character prompt to Gemini CLI:

<the first part of the prompt>
```

Everything else is real: placeholders are filled, branches are taken, nested runs start,
schedules fire, files are written by Output blocks, and Shell command blocks execute. That
makes Mock useful for testing the structure of a workflow.

Two things to keep in mind:

- Mock text is not what a model would say, so a Condition that looks for a model's answer
  will not behave realistically, and a For each block will split the mock text into lines.
  Give the test a realistic list through an Input block's default value instead.
- No block files are written in Mock runs. Use **Preview command & files** to see them.

Pick the engine for a single run in the dock's **Engine** selector, on a schedule, with
`--engine` on the command line, or with `"engine"` in an HTTP request.

## Environment variables for the app itself

| Variable | Meaning |
| --- | --- |
| `PORT` | Port for the web server. Default 4317 |
| `GCW_DATA_DIR` | Folder for workflows, runs and settings. Default `data` in the project folder |
