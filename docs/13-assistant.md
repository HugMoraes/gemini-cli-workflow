# Assistant

The assistant is a chat with Gemini built into the studio. It has read the documentation,
knows how workflows are put together, and can create and change workflows for you, run
them, and explain why a run failed.

Open it with **✦ Assistant** in the top bar, or the **✦ Assistant** button in the bottom
right corner.

## The window

| Part | What it does |
| --- | --- |
| Header | Drag it to move the window |
| Tabs | One per conversation. Click to switch; double-click to rename |
| **+** | Start a new conversation |
| **–** | Minimize. The window becomes the **✦ Assistant** button; a yellow dot means it is still answering |
| **×** on a tab | Close the conversation for good (asks first) |
| Bottom right corner | Drag to resize |
| "Sees: …" | The workflow and block the assistant is told about with your next message |

The position, size and whether the window was open are remembered in your browser.
Conversations are stored on the server and stay until you close them.

Type a message and press **Enter** (**Shift+Enter** for a new line). Answers stream in as
they are written; tool calls the assistant makes (reading docs, running the studio tool)
are listed above its answer. **■ Stop** ends the answer early. You can write your next
message while it answers, and other conversations can answer at the same time.

When it finishes answering in a conversation while the window is minimized, a message
with an **Open** button appears.

## Several conversations

Each tab is a separate conversation with its own memory: a separate Gemini CLI session,
continued with `--resume` on every message. Use different tabs for different topics.

Closing a tab with **×** asks **"Close this conversation for good?"**. Confirming deletes
the conversation and its Gemini session; it cannot be opened again. Minimizing the window
never deletes anything.

## What it knows and can do

The assistant runs Gemini CLI with **your normal Gemini environment**: your
`~/.gemini/settings.json` (authentication, MCP servers, model settings), your
`~/.gemini/GEMINI.md`, your skills, sub-agents and extensions. On top of that it gets
its own instructions and three skills of its own:

| Skill | Used for |
| --- | --- |
| `studio-guide` | Answering questions about the studio, from this documentation |
| `workflow-builder` | Creating and changing workflows |
| `workflow-runner` | Running workflows and investigating runs and failures |

With every message it is told which workflow you have open, which block is selected, and
which run you are viewing, so "this workflow" and "this block" work.

### Creating and changing workflows

Describe what you want, for example:

- "Create a workflow where three agents review a text in parallel and a fourth merges
  their findings."
- "In this workflow, give the Summary block the original request and the results
  separately."
- "Make the Each task block output a plain list instead of sections."

The assistant writes the workflow and saves it through the studio's data tool
(`tools/studio.js`), which checks it the same way the editor does: block types,
connections, loops, references to other workflows, and `{{in.name}}` placeholders. A
message with an **Open** button appears as soon as it is saved, and the editor updates
live if you have that workflow open.

It never deletes workflows.

### Running and debugging

Ask "why did the last run fail?" or "test this workflow with the mock engine". It reads
the run's record, finds the first failing block and explains the cause. It can start runs
itself; for long or file-changing runs it suggests that you press **Run** in the editor
instead, where you can watch and stop them.

## Settings

In **Settings** (engine button at the top right), under **Assistant**:

| Setting | Meaning |
| --- | --- |
| Assistant model | Model for the assistant. Empty uses the default model |
| Assistant approval mode | `auto_edit` (default): can edit files and run only the studio's data tool. `yolo`: acts without asking, including any command. `plan`: read-only; it can explain but not save workflows |

It needs a working Gemini CLI. With the mock engine it replies with a notice instead of an
answer.

## Where things are stored

| Path | Contents |
| --- | --- |
| `data/assistant/conversations/<id>.json` | Messages and the Gemini session id of each conversation |
| `data/assistant/ws/` | The folder Gemini CLI runs in for the assistant: its `GEMINI.md` and `.gemini/skills/` (rewritten from `assistant/` in the project on every message) |
| `assistant/` | The source of the assistant's instructions and skills. Edit these to change its behaviour |

The Gemini CLI sessions themselves are kept by Gemini CLI in `~/.gemini/tmp/`.
