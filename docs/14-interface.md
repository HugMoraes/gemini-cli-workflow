# Interface

## Panels

The screen has three panels around the canvas: **Blocks** on the left, the settings of the
selection on the right, and the bottom panel with Run, Block output, Runs and Trigger.

| To | Do this |
| --- | --- |
| Resize the left or right panel | Drag the thin edge between it and the canvas |
| Resize the bottom panel | Drag its top edge |
| Hide or show the left or right panel | Click the small arrow on its edge, or double-click the edge |
| Hide or show the bottom panel | Click **▾** at its right end. Clicking any of its tabs shows it again |

Sizes and hidden panels are remembered in this browser. A panel that the tutorial needs is
shown again automatically.

## Tutorial

The guided tour highlights one part of the screen at a time and explains it. It starts by
itself the first time you open the studio.

| Control | Action |
| --- | --- |
| **Next** / **Back** | Move through the steps (also the → and ← keys) |
| **Skip tutorial** | Close it (also `Esc`) |
| **Finish** | Close it after the last step |
| **Tutorial** in the top bar | Take it again at any time |

## Choosing folders

Wherever the studio asks for a folder (the workflow's project directory, an agent block's
directory, a shell block's working directory) you get the same chooser:

| Option | Meaning |
| --- | --- |
| The first entry | The default. For a workflow: **Auto — Gemini default folder** (your home folder). For a block: the workflow's project directory |
| **Folders known to Gemini CLI** | Folders Gemini CLI has been used in (its project history) and folders you trusted in Gemini CLI, that exist on this computer |
| **Custom path…** | Type any folder. A warning appears if it does not exist |

See [Gemini CLI features](05-gemini-cli-features.md#which-folder-the-project-directory)
for what the project directory is used for.

## Detected Gemini environment

The studio reads what your Gemini CLI setup provides: sub-agents, skills, MCP servers and
extensions from Gemini CLI itself, your `~/.gemini` folder, the project folder and
installed extensions.

- In the workflow settings (click the empty canvas), **Gemini environment** lists them for
  the workflow's project directory.
- On each agent block, **Sub-agents, skills, MCP** lists them with tick boxes. Ticked
  items are available to that agent; untick one to block it for that block only.
- **↻ Rescan** reads the folders again after you install something.

Details: [Gemini CLI features](05-gemini-cli-features.md#detected-skills-sub-agents-mcp-servers-and-extensions).

## Messages and questions

- Short messages appear at the bottom of the screen. Some carry a button, for example
  **Open** when the assistant saved a workflow.
- Anything that deletes or stops something asks first in a small dialog: deleting a
  workflow or a schedule, stopping all runs, closing an assistant conversation.

## Keyboard

| Key | Where | Action |
| --- | --- | --- |
| `Del` / `Backspace` | Canvas | Delete the selected block or connection |
| `Esc` | Canvas | Deselect |
| `Esc` | Docs, tutorial | Close |
| `Enter` | Assistant | Send (`Shift+Enter` for a new line) |
| `→` / `←` | Tutorial | Next / back |
