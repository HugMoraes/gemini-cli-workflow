---
name: workflow-runner
description: Runs workflows of Gemini CLI Workflow Studio and investigates past runs, failures, skipped blocks and empty outputs. Use when the user asks to run or test a workflow, or asks why a run failed, what a block produced, or why output is missing.
---

# Running workflows and investigating runs

```
node "{{STUDIO}}" runs ["<workflow>"] [--limit N]    # recent runs, newest first
node "{{STUDIO}}" run-get <run id>                   # status, result, each block's status/error/output/warnings
node "{{STUDIO}}" run-get <run id> --full            # everything, including logs and tool calls
node "{{STUDIO}}" run "<workflow>" --input "..." [--var k=v] [--engine mock|gemini]
```

## Running

- `run` waits for the run to finish and prints the result. It runs in its own process,
  so it does not appear as live in the editor, but it is saved and listed in the Runs tab.
- Use `--engine mock` to test the wiring without calling a model (agents return
  placeholder text). Use the real engine only when the user wants real results: agents
  may take a long time and can modify files (their default approval is `auto_edit`).
- For long or file-changing workflows, suggest that the user starts it from the editor
  (**Run** button) instead, where they can watch and stop it.

## Investigating a failure

1. `runs "<workflow>"` to find the run (or use the id the user gives).
2. `run-get <id>`. Find the first block with status `error`; blocks after it are
   `skipped` because of it.
3. Read its `error` and `warnings`. Common causes:

| Symptom | Cause and fix |
| --- | --- |
| `exited with code 41` | Gemini CLI is not authenticated: Settings → Environment (`GEMINI_API_KEY`) or sign in with `gemini` once |
| Agent says it cannot write or run commands | Approval mode `default` or `plan`; use `yolo`/`auto_edit` or list tools under Tool policy → Always allow |
| Warning "no connected input is named" | A `{{in.name}}` does not match any connection alias or source block name |
| Placeholder left literally in output | Misspelled block name |
| Block `skipped` without failure upstream | It is on the Condition branch not taken |
| For each split into odd items | Upstream output is not a clean list; ask that agent for a JSON array, or set `split` explicitly |
| "Nesting limit reached" | A workflow calls itself without a Condition that stops it |
| "Working directory does not exist" | Fix the project directory in the workflow settings |

4. Load the workflow with `get`, propose the fix, and apply it with the
   `workflow-builder` skill if the user agrees (or if they asked you to fix it).

The documentation page `{{DOCS}}/12-troubleshooting.md` lists more cases.
