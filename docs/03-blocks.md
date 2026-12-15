# Blocks

Every block has a **Name**. Names matter: other blocks can refer to a block's output as
`{{Block name}}`, so keep them unique within a workflow.

Most blocks also have an **Inputs** section listing what is wired into them. That is
covered in [Inputs and placeholders](04-inputs-and-placeholders.md).

## Input

Emits the text the run was started with.

| Setting | Meaning |
| --- | --- |
| Variable key | Empty: emit the run's input text. Set to `KEY`: emit the run variable `KEY` instead |
| Default value | Used when the run supplies nothing |

A workflow can have several Input blocks, for example one for the main input and one per
variable. Input blocks cannot receive connections.

## Gemini agent

Runs Gemini CLI once in headless mode and outputs the model's final answer.

**Prompt** is the text sent to the model. Placeholders are filled in first. An empty
prompt means `{{input}}`.

### Model & execution

| Setting | Meaning |
| --- | --- |
| Model | Passed as `--model`. Empty uses the default model from Settings, or the CLI's own default. Aliases: `auto`, `pro`, `flash`, `flash-lite` |
| Approval mode | `auto_edit` (**default**), `yolo`, `default` or `plan`. See the note below |
| Timeout (s) | The run is killed after this many seconds. Default **7200 (2 hours)** |
| Retries | Extra attempts after a failure, up to 5. Default 0 |
| Max turns | Limits model/tool round trips (`model.maxSessionTurns`) |
| Sandbox | Adds `--sandbox`. **Off by default.** Needs a sandbox (Docker, Podman, or the platform one) set up for Gemini CLI |

> **Headless runs cannot ask you anything.** New agent blocks use `auto_edit`: the
> agent may edit files in the block's folders, but not run shell commands. Pick `plan` for
> read-only work. Pick `yolo` only when the agent has to run commands: every tool the model
> chooses then runs without asking. In `default` mode, any tool that would normally ask for
> confirmation is refused unless you allow it under **Tool policy**.

### Context & memory

| Setting | Meaning |
| --- | --- |
| Workspace | **Isolated** (**default**): the CLI runs in a private folder that belongs to this block. **Project directory**: the CLI runs inside a real folder |
| Directory | (Project directory mode) the folder. **Workflow's project directory** (default), a folder Gemini CLI has used before, or **Custom path…** |
| Extra directories | More folders the agent may read and edit (`--include-directories`) |
| Context (GEMINI.md) | Standing instructions and background for this block |
| Conversation | **Fresh**: no memory. **Resume**: continue this block's previous session |
| System prompt override | Replaces Gemini CLI's whole built-in system prompt |

Which workspace mode to pick, and what each setting turns into, is explained in
[Gemini CLI features](05-gemini-cli-features.md).

### Sub-agents, skills, MCP

This section has two parts.

**Detected in your Gemini environment.** The studio scans what Gemini CLI would load for
this block's folder and lists it: sub-agents, skills, MCP servers and extensions from
Gemini CLI itself (built-in), your user folder (`~/.gemini`, `~/.agents`), the project
folder (`.gemini`, `.agents`) and installed extensions. The source of each item is shown
next to its name. Everything ticked is available to the agent automatically; **untick an
item to block it for this block only**. **↻ Rescan** reads the folders again.

**From this workflow's library.** Extra items you defined for this workflow (click the
empty canvas, then **Library**). Tick them to give them to this block.

| Setting | Meaning |
| --- | --- |
| Use only the library MCP servers ticked here | Hides every detected MCP server from this block |

How switching off works is described in
[Gemini CLI features](05-gemini-cli-features.md#detected-skills-sub-agents-mcp-servers-and-extensions).

### Tool policy

Empty by default: nothing is denied and nothing extra is allowed.

| Setting | Meaning |
| --- | --- |
| Always allow | Tool names that may run without confirmation, one per line. Wildcards work, e.g. `mcp_github_*`. Mostly useful when the approval mode is not `yolo` |
| Always deny | Tool names the model must not use. Denied tools are hidden from it |

### Advanced

| Setting | Meaning |
| --- | --- |
| Environment variables | `KEY=value` lines added to this block's process |
| settings.json overrides | Any Gemini CLI setting, as JSON, for this block only |
| Extra CLI arguments | One per line, appended to the command |

**Preview command & files** shows exactly what the block will execute.

## Merge

Builds text from a template, without calling a model. Use it to combine outputs, add fixed
text, or reshape data before the next block.

| Setting | Meaning |
| --- | --- |
| Template | Text with placeholders. Empty means `{{input}}` |

## Condition

Tests some text and continues down one of two branches. It has two output dots, **true**
and **false**. Blocks wired to the branch that is not taken are skipped, and so is
everything that depends only on them.

| Setting | Meaning |
| --- | --- |
| Test | contains, does not contain, equals, matches regex, is not empty |
| Value | What to compare with |
| Case sensitive | Off by default |
| Text to test | Empty means `{{input}}` |

The Condition's own output is its input, unchanged, so the next block receives the same
text the Condition examined.

Tip: to make a model decide, put an agent before the Condition with a prompt such as
"Answer with exactly YES or NO", then test **contains** `YES`.

## Workflow

Runs another saved workflow and outputs its result. This lets you build a workflow once
and reuse it as a single block.

| Setting | Meaning |
| --- | --- |
| Workflow to run | Any other workflow, or **This workflow (calls itself)** |
| Input to send | Becomes the other workflow's run input. Empty means `{{input}}` |
| Variables to send | `KEY=value` lines. Added on top of the current run's variables, which are passed along too |

The other workflow runs as a separate, nested run. Open it from this block's **Block
output**. If it fails, this block fails with its error. The engine (Gemini CLI or Mock) is
inherited from the calling run.

The called workflow is loaded when the block runs, so it always uses the latest saved
version.

> A workflow that calls itself needs a Condition before this block so it eventually takes
> another branch. Nesting stops with an error at 8 levels.

## For each

Takes a list, and runs a workflow once for every item.

| Setting | Meaning |
| --- | --- |
| Workflow to run | The workflow that handles **one** item |
| Split the list by | How the incoming text becomes items (below) |
| Input for each item | What each item run receives as its input. Empty means `{{item}}` |
| Text to split | Empty means `{{input}}` |
| At a time | How many item runs may be in progress together (1 to 16) |
| Maximum items | Safety limit. Extra items are dropped with a warning. Default 50, maximum 500 |
| If an item fails | Keep going, or stop and fail this block |
| Wait for the item runs to finish | On: collect their results. Off: just start them and move on |
| Collected output | Sections, Template, or JSON (see [Output](#output)) |
| Variables to send | `KEY=value` lines, per item |

### Splitting

| Mode | Items are |
| --- | --- |
| Auto | The elements of a JSON array if the text is one (or contains one inside a code fence); otherwise the non-empty lines |
| Lines | Non-empty lines. List markers such as `-`, `*`, `1.` and `[ ]` are removed unless you untick that option |
| JSON array | The elements of the array. If the JSON is an object, its first array property is used |
| A separator | Pieces between a separator such as `,` or `\n` |
| Regular expression | Every match of the pattern (group 1 if it has one) |

### Placeholders for the item

| Placeholder | Value |
| --- | --- |
| `{{item}}` | The item. A JSON object or array is given as JSON text |
| `{{item.field}}` | One field, when the item is a JSON object. Nested: `{{item.user.email}}` |
| `{{index}}` | Position in the list, starting at 1 |
| `{{count}}` | Number of items |

### Output

With **Wait** on, the output is every item's result in list order. Choose the format under
**Collected output → Format**:

| Format | Output |
| --- | --- |
| Sections (default) | One `### Item n: <start of the item>` heading per item, followed by that item's result |
| Template | Your own text per item, with no headings, joined by a separator you choose |
| JSON | `[{ "item": ..., "output": "..." }]`; failed items carry `"error"` instead |

For **Template**:

| Setting | Meaning |
| --- | --- |
| Text for each item | Written once per item. Empty means `{{output}}`, the item run's result as it is |
| Join items with | Placed between items. `\n` (default) is a line break, `\n\n` a blank line; any text such as `, ` works |
| Leave out items whose text is empty | On by default |

Placeholders in **Text for each item**: `{{output}}`, `{{item}}`, `{{item.field}}`,
`{{index}}`, `{{count}}`, and `{{error}}` (the error text when that item failed, otherwise
empty). For example `- {{index}}. {{item}}: {{output}}` gives a plain list.

The block fails only if every item failed, or if you chose to stop on failure.

With **Wait** off, the output is the list of run ids that were started. Those runs carry
on by themselves and are not stopped when the parent run is stopped.

See the recipe [One run per task from a list](06-recipes.md#one-run-per-task-from-a-list).

## Shell command

Runs a command in your system shell and outputs what it prints.

| Setting | Meaning |
| --- | --- |
| Command | The command line |
| Working directory | **Workflow's project directory** (default), a folder known to Gemini CLI, or a custom path |
| Timeout (s) | Default **1800 (30 minutes)** |

Text wired into the block is sent to the command on **standard input**. It is never
inserted into the command line, so model output cannot change what is executed. A non-zero
exit code fails the block. The environment variable `WF_RUN_ID` holds the run id.

## Output

Marks the result of the workflow.

| Setting | Meaning |
| --- | --- |
| Template | Empty means `{{input}}` |
| Write to file | Optional path. Placeholders such as `{{date}}` and `{{run.id}}` work. Relative paths go into the project directory, or `data/outputs` if none is set |
| Append instead of overwrite | Adds to the file |

A workflow may have several Output blocks.
