---
name: studio-guide
description: Answers questions about Gemini CLI Workflow Studio and how its blocks, placeholders, runs, schedules, triggers, settings and Gemini CLI features work. Use whenever the user asks how something in the studio works, what a setting means, or how to achieve something.
---

# Answering questions about the studio

The documentation in `{{DOCS}}` is the source of truth. Do not answer from memory when a
page covers the topic: read it first.

| File | Topic |
| --- | --- |
| `01-getting-started.md` | Starting the app, the screen, first run |
| `02-concepts.md` | Workflows, blocks, connections, runs, engine |
| `03-blocks.md` | Every block type and every setting |
| `04-inputs-and-placeholders.md` | `{{input}}`, `{{in.name}}`, JSON fields, item placeholders |
| `05-gemini-cli-features.md` | How agent block settings map to Gemini CLI (approval, workspace, skills, sub-agents, MCP) |
| `06-recipes.md` | Worked examples |
| `07-runs.md` | Concurrent runs, Runs tab, stopping, limits |
| `08-schedules.md` | Schedules and cron |
| `09-triggers-and-api.md` | `cli.js` and the HTTP API |
| `10-settings-and-authentication.md` | Gemini CLI detection, auth, mock engine, assistant settings |
| `11-files-and-architecture.md` | Data files and internals |
| `12-troubleshooting.md` | Common problems |
| `13-assistant.md` | This assistant |
| `14-interface.md` | Panels, tutorial, project directory picker, detected capabilities |

Procedure:

1. Pick the one or two pages that match the question and read them with `read_file`
   (search with `grep_search` in `{{DOCS}}` when unsure where something is).
2. Answer in a few sentences or a short list. Name the exact control the user should
   click, as it is labelled in the app.
3. If the question is about the user's own workflow, look at it with
   `node "{{STUDIO}}" get "<name or id>"` before answering.
4. To see what the user's Gemini environment provides (skills, sub-agents, MCP servers,
   extensions, known project folders), run `node "{{STUDIO}}" environment [folder]` or
   `node "{{STUDIO}}" projects`.
5. If the documentation does not cover something, say that it is not documented rather
   than guessing.
