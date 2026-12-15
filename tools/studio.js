#!/usr/bin/env node
'use strict';
// Command-line access to the studio's data, used by the built-in assistant (and
// usable by you). Writes go through the same validation and storage as the editor,
// and an open editor picks the change up live.
//
//   node tools/studio.js list
//   node tools/studio.js get <workflow name or id>
//   node tools/studio.js validate <file.json | ->
//   node tools/studio.js save <file.json | -> [--dry-run]
//   node tools/studio.js schema
//   node tools/studio.js environment [project dir]
//   node tools/studio.js projects
//   node tools/studio.js runs [workflow] [--limit N]
//   node tools/studio.js run-get <run id> [--full]
//   node tools/studio.js run <workflow> [--input text] [--var k=v]... [--engine auto|gemini|mock]
const fs = require('fs');
const path = require('path');
const store = require('../lib/store');
const env = require('../lib/environment');

const TYPES = ['input', 'agent', 'merge', 'condition', 'workflow', 'foreach', 'shell', 'output'];
const DEFAULTS = {
  input: { defaultValue: '' },
  agent: { prompt: '{{input}}', approvalMode: 'auto_edit', workspace: 'isolated', session: 'fresh' },
  merge: { template: '{{input}}' },
  condition: { mode: 'contains', value: '' },
  workflow: { workflowId: '', input: '{{input}}' },
  foreach: { workflowId: '', split: 'auto', itemInput: '{{item}}', concurrency: 2, maxItems: 50, onError: 'continue', join: 'text' },
  shell: { command: '' },
  output: { filePath: '' },
};
const SCHEMA = {
  workflow: { name: 'string (required)', description: 'string', defaults: { cwd: 'project directory; "" = Gemini default folder' }, library: { subagents: '[{id,name,description,prompt,tools,model,temperature,maxTurns,timeoutMins}]', skills: '[{id,name,description,body}]', mcpServers: '[{id,name,config (JSON text)}]' }, nodes: '[{id,type,name,x,y,config}]', edges: '[{id,from,to,fromPort,alias,include}]' },
  edge: { from: 'node id', to: 'node id', fromPort: '"out", or "true"/"false" from a condition', alias: 'name used as {{in.alias}} in the target', include: 'false = not part of {{input}} in the target' },
  blocks: {
    input: { key: 'empty = run input; else emits run variable KEY', defaultValue: 'text when the run supplies nothing' },
    agent: { prompt: 'template', model: 'e.g. flash, pro', approvalMode: 'auto_edit (default) | yolo | default | plan', timeoutSec: 'default 7200', retries: '0-5', maxSessionTurns: 'number', sandbox: 'boolean (default false)', workspace: 'isolated (default) | directory', cwd: 'folder for directory mode; empty = workflow project directory', includeDirectories: 'one path per line', contextMd: 'GEMINI.md text', session: 'fresh | resume', systemPrompt: 'replaces the built-in system prompt', subagents: '[library ids]', skills: '[library ids]', mcpServers: '[library ids]', disabledSkills: '[detected skill names to block]', disabledAgents: '[detected sub-agent names to block]', disabledMcp: '[detected MCP server names to hide]', disabledExtensions: '[extension names to disable]', onlySelectedMcp: 'boolean', allowTools: 'one tool per line', denyTools: 'one tool per line (default none)', env: 'KEY=value lines', settingsJson: 'JSON text (isolated only)', extraArgs: 'one per line' },
    merge: { template: 'template' },
    condition: { mode: 'contains | not_contains | equals | regex | not_empty', value: 'string', caseSensitive: 'boolean', source: 'template, default {{input}}' },
    workflow: { workflowId: 'id of another workflow, or "__self__"', input: 'template', vars: 'KEY=value lines (templates allowed)' },
    foreach: { workflowId: 'workflow run once per item, or "__self__"', split: 'auto | lines | json | delimiter | regex', delimiter: 'for split=delimiter', pattern: 'for split=regex', stripMarkers: 'boolean (default true)', source: 'template, default {{input}}', itemInput: 'template with {{item}}, {{item.field}}, {{index}}, {{count}}', concurrency: '1-16', maxItems: '1-500', onError: 'continue | stop', wait: 'boolean (default true)', join: 'text | json | template', resultTemplate: 'for join=template: {{output}}, {{item}}, {{index}}, {{count}}, {{error}}', separator: 'for join=template, default \\n', vars: 'KEY=value lines' },
    shell: { command: 'command line; input arrives on stdin', cwd: 'empty = project directory', timeoutSec: 'default 1800' },
    output: { template: 'template', filePath: 'optional path, templates allowed', append: 'boolean' },
  },
  placeholders: ['{{input}}', '{{in.name}}', '{{Block name}}', '{{X.json.a.b}}', '{{workflow.input}}', '{{vars.KEY}}', '{{run.id}}', '{{date}}', '{{time}}', '{{item}} {{item.field}} {{index}} {{count}} (for each only)'],
};

const out = (obj) => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
function fail(msg, extra) {
  out({ ok: false, error: msg, ...(extra || {}) });
  process.exit(1);
}
function readInput(arg) {
  if (!arg) fail('Give a JSON file path, or - to read from stdin.');
  const text = arg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(arg), 'utf8');
  try { return JSON.parse(text); } catch (e) { fail('Not valid JSON: ' + e.message); }
}
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

// Checks a workflow and fills in what can be inferred. Returns { wf, errors, warnings }.
function check(input) {
  const errors = [], warnings = [];
  const wf = JSON.parse(JSON.stringify(input || {}));
  if (!String(wf.name || '').trim()) errors.push('"name" is required.');
  wf.nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
  wf.edges = Array.isArray(wf.edges) ? wf.edges : [];
  if (!wf.nodes.length) errors.push('The workflow has no blocks ("nodes").');
  const ids = new Set();
  wf.nodes.forEach((n, i) => {
    if (!n || typeof n !== 'object') return errors.push(`nodes[${i}] is not an object.`);
    if (!TYPES.includes(n.type)) errors.push(`Block ${n.name || i}: unknown type "${n.type}". Use one of: ${TYPES.join(', ')}.`);
    if (!store.safeId(n.id)) n.id = 'n_' + (slug(n.name) || i) + '_' + Math.random().toString(36).slice(2, 6);
    if (ids.has(n.id)) errors.push(`Duplicate block id "${n.id}".`);
    ids.add(n.id);
    n.name = String(n.name || n.type);
    n.config = { ...(DEFAULTS[n.type] || {}), ...(n.config || {}) };
  });
  const names = wf.nodes.map((n) => n.name.trim().toLowerCase());
  names.forEach((nm, i) => { if (names.indexOf(nm) !== i) warnings.push(`Two blocks are named "${wf.nodes[i].name}"; {{${wf.nodes[i].name}}} would be ambiguous.`); });
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const byName = new Map(wf.nodes.map((n) => [n.name.trim().toLowerCase(), n]));
  wf.edges.forEach((e, i) => {
    // Accept block names in from/to for convenience.
    for (const k of ['from', 'to']) if (e && !byId.has(e[k]) && byName.has(String(e[k] || '').trim().toLowerCase())) e[k] = byName.get(String(e[k]).trim().toLowerCase()).id;
    if (!e || !byId.has(e.from) || !byId.has(e.to)) return errors.push(`edges[${i}] refers to a block that does not exist (${e && e.from} -> ${e && e.to}).`);
    if (e.from === e.to) errors.push(`edges[${i}] connects a block to itself.`);
    const src = byId.get(e.from);
    e.fromPort = e.fromPort || 'out';
    if (src.type === 'condition' && !['true', 'false'].includes(e.fromPort)) errors.push(`edges[${i}]: connections from the condition "${src.name}" need fromPort "true" or "false".`);
    if (src.type !== 'condition' && e.fromPort !== 'out') errors.push(`edges[${i}]: fromPort must be "out" for a ${src.type} block.`);
    if (src.type === 'output') errors.push(`edges[${i}]: Output blocks have no outgoing connections.`);
    if (byId.get(e.to).type === 'input') errors.push(`edges[${i}]: Input blocks cannot receive connections.`);
    if (!store.safeId(e.id)) e.id = 'e_' + Math.random().toString(36).slice(2, 10);
  });
  if (!errors.length) {
    const engine = require('../lib/engine');
    if (engine.findCycle(wf)) errors.push('The connections contain a loop. They must flow one way; use a "foreach" block to repeat work.');
  }
  const existing = new Set(store.listWorkflows().map((w) => w.id));
  for (const n of wf.nodes) {
    if ((n.type === 'workflow' || n.type === 'foreach') && n.config.workflowId !== '__self__' && n.config.workflowId !== wf.id && !existing.has(n.config.workflowId)) {
      errors.push(`Block "${n.name}": workflowId "${n.config.workflowId || ''}" does not exist. Run "list" to see workflow ids.`);
    }
    if (n.type === 'agent') {
      for (const key of ['subagents', 'skills', 'mcpServers']) {
        const libIds = new Set(((wf.library || {})[key] || []).map((x) => x.id));
        for (const id of n.config[key] || []) if (!libIds.has(id)) errors.push(`Block "${n.name}": ${key} id "${id}" is not in the workflow library.`);
      }
    }
    // {{in.x}} must match a connection's alias or its source block's name.
    const texts = Object.values(n.config).filter((v) => typeof v === 'string').join('\n');
    const inc = wf.edges.filter((e) => e.to === n.id);
    for (const m of texts.matchAll(/\{\{\s*in\.([^}.]+?)(?:\.json[^}]*)?\s*\}\}/g)) {
      const want = m[1].trim().toLowerCase();
      if (!inc.some((e) => String(e.alias || '').trim().toLowerCase() === want || byId.get(e.from).name.trim().toLowerCase() === want)) {
        warnings.push(`Block "${n.name}" uses {{in.${m[1]}}} but no connection into it has that name.`);
      }
    }
  }
  // Lay out blocks that have no position: columns by depth, rows in order.
  if (!errors.length && wf.nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y))) {
    const depth = new Map();
    const visit = (id) => {
      if (depth.has(id)) return depth.get(id);
      depth.set(id, 0);
      const d = Math.max(0, ...wf.edges.filter((e) => e.to === id).map((e) => visit(e.from) + 1));
      depth.set(id, d);
      return d;
    };
    const rows = {};
    for (const n of wf.nodes) {
      const d = visit(n.id);
      rows[d] = (rows[d] || 0) + 1;
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) { n.x = 40 + d * 300; n.y = 40 + (rows[d] - 1) * 150; }
    }
  }
  return { wf, errors, warnings };
}

function summary(wf) {
  return {
    id: wf.id, name: wf.name, description: wf.description || '', projectDirectory: (wf.defaults && wf.defaults.cwd) || '(Gemini default)',
    blocks: wf.nodes.map((n) => ({ id: n.id, type: n.type, name: n.name })),
    connections: wf.edges.map((e) => {
      const a = wf.nodes.find((n) => n.id === e.from), b = wf.nodes.find((n) => n.id === e.to);
      return `${a ? a.name : e.from}${e.fromPort !== 'out' ? ' (' + e.fromPort + ')' : ''} -> ${b ? b.name : e.to}${e.alias ? ' as ' + e.alias : ''}${e.include === false ? ' [not in {{input}}]' : ''}`;
    }),
  };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  store.ensureDirs();
  const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  switch (cmd) {
    case 'list':
      return out(store.listWorkflows());
    case 'get': {
      const wf = store.getWorkflow(rest.join(' '));
      if (!wf) fail('Workflow not found. Run "list".');
      return out({ summary: summary(wf), workflow: wf });
    }
    case 'schema':
      return out(SCHEMA);
    case 'validate': {
      const { wf, errors, warnings } = check(readInput(rest[0]));
      return out({ ok: !errors.length, errors, warnings, summary: errors.length ? undefined : summary(wf) });
    }
    case 'save': {
      const input = readInput(rest[0]);
      const { wf, errors, warnings } = check(input);
      if (errors.length) fail('The workflow was not saved.', { errors, warnings });
      const prev = wf.id && store.getWorkflow(wf.id);
      if (!prev) {
        let id = 'wf_' + (slug(wf.name) || 'workflow');
        while (store.getWorkflow(id) && store.getWorkflow(id).id === id) id = 'wf_' + slug(wf.name) + '_' + Math.random().toString(36).slice(2, 5);
        wf.id = id;
      }
      if (rest.includes('--dry-run')) return out({ ok: true, dryRun: true, warnings, summary: summary(wf) });
      const saved = store.saveWorkflow(wf);
      return out({ ok: true, created: !prev, id: saved.id, rev: saved.rev, warnings, summary: summary(saved), note: 'Saved. The studio shows it in the workflow list right away.' });
    }
    case 'environment': {
      const dir = rest[0] || env.defaultProjectDir();
      return out(env.publicDetect(dir));
    }
    case 'projects':
      return out({ default: env.defaultProjectDir(), known: env.knownProjects() });
    case 'runs': {
      const target = rest.find((a) => !a.startsWith('--'));
      const wf = target ? store.getWorkflow(target) : null;
      if (target && !wf) fail('Workflow not found.');
      return out(store.listRuns({ workflowId: wf ? wf.id : null, children: true, limit: Number(flag('--limit')) || 20 }));
    }
    case 'run-get': {
      const run = store.getRun(rest[0]);
      if (!run) fail('Run not found.');
      if (rest.includes('--full')) return out(run);
      const clip = (s, n) => (String(s || '').length > n ? String(s).slice(0, n) + '…[truncated]' : s);
      return out({
        ...store.runSummary(run), result: clip(run.result, 4000),
        blocks: Object.values(run.nodes).map((n) => ({ name: n.name, type: n.type, status: n.status, error: n.error, output: clip(n.output, 1500), warnings: (n.log || []).filter((l) => l.level !== 'info').map((l) => l.text).slice(0, 10) })),
      });
    }
    case 'run': {
      const target = rest.find((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));
      const wf = store.getWorkflow(target);
      if (!wf) fail('Workflow not found.');
      const vars = {};
      rest.forEach((a, i) => { if (a === '--var') { const kv = String(rest[i + 1] || ''); const j = kv.indexOf('='); if (j > 0) vars[kv.slice(0, j)] = kv.slice(j + 1); } });
      const engine = require('../lib/engine');
      const { onStopSignal } = require('../lib/processes');
      const run = engine.startRun(wf, { input: flag('--input') || '', vars, engine: flag('--engine'), trigger: 'cli', label: 'assistant' });
      onStopSignal(() => run.cancel());
      const s = await run.done;
      return out({ runId: s.id, status: s.status, engine: s.engine, result: s.result, error: s.error });
    }
    default:
      process.stderr.write(fs.readFileSync(__filename, 'utf8').split('\n').slice(4, 18).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
      process.exit(cmd ? 2 : 0);
  }
}

main().catch((e) => fail(e.message));
