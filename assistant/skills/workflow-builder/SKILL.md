---
name: workflow-builder
description: Creates new workflows and edits existing ones in Gemini CLI Workflow Studio (blocks, connections, prompts, named inputs, for-each fan-out, nested workflows, library sub-agents, skills and MCP servers). Use whenever the user asks to build, change, extend, fix or reorganise a workflow or a block.
---

# Building and editing workflows

All changes go through the data tool:

```
node "{{STUDIO}}" list                       # existing workflows (id, name)
node "{{STUDIO}}" get "<name or id>"         # summary + full JSON
node "{{STUDIO}}" schema                     # every block type and config key
node "{{STUDIO}}" validate <file.json>       # check without saving
node "{{STUDIO}}" save <file.json>           # validate and save (creates or updates)
node "{{STUDIO}}" environment [folder]       # skills / sub-agents / MCP servers the user already has
```

Write the workflow JSON to a temporary file in your working folder (for example
`draft.json`), then `validate`, fix every error, then `save`. `save` refuses invalid
workflows and reports errors and warnings; read them and fix them. Treat warnings about
`{{in.…}}` names seriously: they mean a placeholder will be empty.

## Workflow JSON

```json
{
  "id": "wf_existing_id_or_omit_for_new",
  "name": "Readable name",
  "description": "What it does, in one sentence",
  "defaults": { "cwd": "" },
  "library": { "subagents": [], "skills": [], "mcpServers": [] },
  "nodes": [
    { "id": "n_in", "type": "input", "name": "Request", "config": { "defaultValue": "" } },
    { "id": "n_a", "type": "agent", "name": "Research", "config": { "prompt": "Research this:\n\n{{input}}" } },
    { "id": "n_out", "type": "output", "name": "Result", "config": {} }
  ],
  "edges": [
    { "from": "n_in", "to": "n_a" },
    { "from": "n_a", "to": "n_out" }
  ]
}
```

- Omit `id` to create a new workflow; keep it to update one. Keep existing block ids.
- `x`/`y` are optional: blocks without a position are laid out automatically.
- `defaults.cwd` is the project folder. Leave it `""` to use Gemini's default folder, or
  use a folder from `node "{{STUDIO}}" projects` when the user names a project.
- Edge `from`/`to` may be block ids or block names.

## Block types (most-used settings)

| type | config |
| --- | --- |
| `input` | `defaultValue`; `key` to emit a run variable instead of the run input |
| `agent` | `prompt` (template). Optional: `model`, `approvalMode` (`auto_edit` default, `yolo`, `default`, `plan`), `timeoutSec` (default 7200), `workspace` (`isolated` default, or `directory`), `contextMd`, `session` (`fresh`/`resume`), `subagents`/`skills`/`mcpServers` (library ids), `allowTools`/`denyTools` |
| `merge` | `template` |
| `condition` | `mode` (`contains`, `not_contains`, `equals`, `regex`, `not_empty`), `value`, `source` (default `{{input}}`). Outgoing edges need `"fromPort": "true"` or `"false"` |
| `workflow` | `workflowId` (another workflow's id, or `"__self__"`), `input` (template), `vars` (`KEY=value` lines) |
| `foreach` | `workflowId` (runs once per item), `split` (`auto`, `lines`, `json`, `delimiter`, `regex`), `itemInput` (template with `{{item}}`, `{{item.field}}`, `{{index}}`, `{{count}}`), `concurrency`, `maxItems`, `join` (`text`, `json`, `template` + `resultTemplate` and `separator`) |
| `shell` | `command` (input arrives on stdin, never in the command), `cwd`, `timeoutSec` (default 1800) |
| `output` | `template`, `filePath` (optional, templates allowed), `append` |

Run `schema` for the complete list.

## Placeholders

| Placeholder | Value |
| --- | --- |
| `{{input}}` | Everything wired in (several inputs: one `### name` section each) |
| `{{in.name}}` | One connection, by its `alias` or its source block's name |
| `{{Block name}}` | Output of an earlier block |
| `{{X.json.a.b}}` | A value from JSON output |
| `{{workflow.input}}`, `{{vars.KEY}}`, `{{date}}`, `{{run.id}}` | Run data |

To use two inputs separately, give each connection an `alias` and set `"include": false`
on the ones you place by name, so `{{input}}` does not repeat them.

## Design rules

1. **Name blocks clearly** and uniquely; names are how placeholders refer to them.
2. **Parallel work**: wire one block into several agents; a block fed by all of them
   waits for all.
3. **Repeating per item** (tasks, files, rows): make a separate workflow that handles ONE
   item, then call it from a `foreach` block. Ask the upstream agent to "reply with only a
   JSON array" so splitting is reliable. Create the per-item workflow first (save it),
   then use its id in the `foreach` block.
4. **Reuse**: an existing workflow can be one block (`workflow` type).
5. **Decisions**: an agent answers `YES`/`NO`, a `condition` with `contains` `YES` routes
   it; downstream blocks use `{{workflow.input}}` for the original text.
6. Agents default to `auto_edit` approval (files yes, shell commands no) in a private folder.
   If the task works on real files, set the workflow's `defaults.cwd` to the project folder.
   If the task only reads, use `"approvalMode": "plan"`. Use `"yolo"` only when the agent
   has to run commands, and tell the user when you do.
7. Prefer the user's existing skills, sub-agents and MCP servers (see `environment`): they
   are available automatically. Add library items only for new, workflow-specific ones.
8. Library items need an `id` you choose (e.g. `"sa_reviewer"`); reference those ids in
   the agent's `subagents` / `skills` / `mcpServers` arrays.

## After saving

Tell the user the workflow's name, what each block does in one line each, and how to run
it (open it and press **Run**, typing the input in the dock). Offer to test it with the
mock engine: `node "{{STUDIO}}" run "<name>" --engine mock --input "..."` checks the
wiring without calling a model.
