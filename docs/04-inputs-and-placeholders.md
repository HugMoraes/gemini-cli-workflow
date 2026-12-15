# Inputs and placeholders

A placeholder is a name in double braces, such as `{{input}}`. Before a block runs, each
placeholder in its prompt or template is replaced with real text.

Placeholders work in: agent prompts, Merge and Output templates, the Condition's text to
test, Output file paths, and the input and variable fields of Workflow and For each blocks.

## The merged input: `{{input}}`

`{{input}}` is everything wired into the block.

- **One connection:** exactly that block's output.
- **Several connections:** each one under a heading, top to bottom as the source blocks
  appear on the canvas:

```
### Security reviewer
...its output...

### Performance reviewer
...its output...
```

That is convenient when the next block should simply see everything. When you need to
treat inputs differently, use named inputs.

## Named inputs: `{{in.name}}`

Every connection into a block is also available on its own.

Select the block and open **Inputs** in the inspector. There is one row per connection:

| Control | What it does |
| --- | --- |
| The placeholder button, e.g. `{{in.Research}}` | Click to insert it at the cursor in the prompt or template |
| Name field | Give the input a short name of your own. Empty uses the source block's name |
| **in {{input}}** tick box | Untick to leave this input out of `{{input}}`, so it is only used where you place it |

A named connection shows its name on the canvas. A connection left out of `{{input}}` is
drawn dotted.

You can set the same things by clicking the connection line itself.

### Example: the original request plus an agent's answer

You want a reviewer to see the user's request and a draft separately:

1. Wire **Input → Writer → Reviewer**, and also **Input → Reviewer**.
2. Select **Reviewer**, open **Inputs**. Name the connection from Input `request` and the
   one from Writer `draft`.
3. Write the prompt:

```
The user asked for:
{{in.request}}

Here is the draft that was written:
{{in.draft}}

List what the draft is missing compared with the request.
```

Because the prompt no longer uses `{{input}}`, nothing is duplicated. If you do use both,
untick **in {{input}}** on the connections you place by name.

## Any earlier block: `{{Block name}}`

`{{Block name}}` gives the output of any block that has already finished, whether or not
it is wired into this one. Names are matched without regard to upper or lower case.

Prefer `{{in.name}}` when you can: a connection guarantees the other block has finished.
`{{Block name}}` only works if that block is upstream of this one; otherwise it is empty
and a warning appears in the block's log.

## The run itself

| Placeholder | Value |
| --- | --- |
| `{{workflow.input}}` | The text the run was started with, from anywhere in the workflow |
| `{{vars.KEY}}` | A run variable |
| `{{run.id}}` | The run id |
| `{{date}}` | Today's date, `YYYY-MM-DD` (UTC) |
| `{{time}}` | The time, `HH-MM-SS` (UTC), safe for file names |

Run variables come from the **Variables** box in the dock, `--var` on the command line,
`vars` in an HTTP request, a schedule, or a parent Workflow / For each block.

## Reading JSON: `.json.field`

If a block's output is JSON, add `.json` and a path to pick one value:

| Placeholder | Meaning |
| --- | --- |
| `{{in.user.json.email}}` | The `email` field of the input named `user` |
| `{{Fetch.json.items.0.title}}` | Title of the first element of `items` in the output of the block "Fetch" |
| `{{in.user.json}}` | The whole value, re-formatted |

The JSON may be wrapped in a code fence or surrounded by prose; the first parseable array
or object is used. Tip: tell the agent to "reply with JSON only".

## Inside a For each block

| Placeholder | Value |
| --- | --- |
| `{{item}}` | The current item |
| `{{item.field}}` | A field of a JSON item |
| `{{index}}`, `{{count}}` | Position (from 1) and total |

## When a placeholder cannot be filled

| Situation | Result |
| --- | --- |
| Unknown name, e.g. a typo | The placeholder is left in the text as written, and a warning is logged |
| `{{in.name}}` with no such connection | Empty, with a warning that lists the available names |
| A block that has not run (skipped, or not upstream) | Empty, with a warning |
| A JSON path that does not exist | Empty, with a warning |

Warnings are in **Block output → Log**.

## Quick reference

| Placeholder | Value |
| --- | --- |
| `{{input}}` | All connections ticked "in {{input}}", merged |
| `{{in.name}}` | One connection, by its name or its source block's name |
| `{{Block name}}` | Output of an earlier block |
| `….json.a.b` | A value inside JSON output |
| `{{workflow.input}}` | The run's input |
| `{{vars.KEY}}` | A run variable |
| `{{run.id}}`, `{{date}}`, `{{time}}` | Run id, date, time |
| `{{item}}`, `{{item.field}}`, `{{index}}`, `{{count}}` | For each only |
| `{{output}}`, `{{error}}` | For each, in **Text for each item** of the Template output format |
