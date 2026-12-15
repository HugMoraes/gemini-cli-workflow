'use strict';
// Workflow executor. A workflow is a DAG of blocks; a block starts as soon as
// every block wired into it has finished, so independent branches run in parallel.
// Any number of runs can be active at once (also of the same workflow); runs can
// start child runs (Workflow and For each blocks).
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const store = require('./store');
const gemini = require('./gemini');
const { spawnTree, killTree } = require('./processes');

const TERMINAL = new Set(['done', 'error', 'skipped', 'cancelled']);
const MAX_OUTPUT = 2 * 1024 * 1024;
const MAX_DEPTH = 8; // nesting limit for workflows calling workflows
const DEFAULT_AGENT_TIMEOUT = 2 * 60 * 60; // seconds
const DEFAULT_SHELL_TIMEOUT = 30 * 60;
const active = new Map(); // runId -> Run
const bus = new EventEmitter(); // 'run_started' / 'run_finished' for every run in this process

function runId() {
  const d = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  return 'r_' + d + '_' + Math.random().toString(36).slice(2, 6);
}

// One limiter for the whole process: at most settings.maxConcurrency agent/shell
// blocks execute at a time, across all runs and nested runs.
const limiter = { busy: 0, queue: [] };
function pump() {
  const max = store.getSettings().maxConcurrency;
  while (limiter.busy < max && limiter.queue.length) {
    limiter.busy++;
    limiter.queue.shift().resolve(true);
  }
}
function acquire(run) {
  return new Promise((resolve) => { limiter.queue.push({ run, resolve }); pump(); });
}
function release() {
  limiter.busy--;
  pump();
}
function dropWaiters(run) {
  limiter.queue = limiter.queue.filter((w) => (w.run === run ? (w.resolve(false), false) : true));
}

function findCycle(wf) {
  const indeg = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) indeg.set(e.to, indeg.get(e.to) + 1);
  const queue = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  let seen = 0;
  while (queue.length) {
    const id = queue.pop();
    seen++;
    for (const e of wf.edges) if (e.from === id) { indeg.set(e.to, indeg.get(e.to) - 1); if (indeg.get(e.to) === 0) queue.push(e.to); }
  }
  return seen !== wf.nodes.length;
}

function extractJson(text) {
  const t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  for (const cand of [t, fence && fence[1], t.slice(t.indexOf('['), t.lastIndexOf(']') + 1), t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)]) {
    if (!cand) continue;
    try { return JSON.parse(cand); } catch {}
  }
  return undefined;
}
const asText = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
// "name.json.a.b" -> { base: "name", path: ["a","b"] }; no ".json" -> path null
function splitJsonKey(key) {
  const m = key.match(/^(.*?)\.json(?:\.(.*))?$/);
  return m && m[1] ? { base: m[1], path: (m[2] || '').split('.').filter(Boolean) } : { base: key, path: null };
}
function dig(value, pathArr) {
  let v = value;
  for (const p of pathArr) v = v == null ? undefined : v[p];
  return v;
}

/** Turns a block of text into a list of items for the For each block. */
function splitItems(text, cfg) {
  const mode = cfg.split || 'auto';
  const fromJson = () => {
    const j = extractJson(text);
    if (Array.isArray(j)) return j;
    if (j && typeof j === 'object') { const arr = Object.values(j).find(Array.isArray); if (arr) return arr; }
    return null;
  };
  const fromLines = () => {
    let ls = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (cfg.stripMarkers !== false) ls = ls.map((l) => l.replace(/^(?:[-*•]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s*)?/, '').trim()).filter(Boolean);
    return ls;
  };
  if (mode === 'json') {
    const a = fromJson();
    if (!a) throw new Error('The text to split is not a JSON array (or an object containing one).');
    return a;
  }
  if (mode === 'lines') return fromLines();
  if (mode === 'delimiter') {
    const d = String(cfg.delimiter || ',').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    return String(text).split(d).map((s) => s.trim()).filter(Boolean);
  }
  if (mode === 'regex') {
    if (!cfg.pattern) throw new Error('No regular expression set.');
    return [...String(text).matchAll(new RegExp(cfg.pattern, 'gm'))].map((m) => (m[1] !== undefined ? m[1] : m[0]).trim()).filter(Boolean);
  }
  // auto: a JSON array (the whole text, or inside a ``` fence) wins; otherwise lines.
  const trimmed = String(text).trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  for (const cand of [trimmed, fence && fence[1]]) {
    if (!cand) continue;
    try {
      const j = JSON.parse(cand);
      const arr = Array.isArray(j) ? j : j && typeof j === 'object' ? Object.values(j).find(Array.isArray) : null;
      if (arr && arr.length) return arr;
    } catch {}
  }
  return fromLines();
}

class Run extends EventEmitter {
  constructor(workflow, opts = {}) {
    super();
    this.setMaxListeners(200);
    this.wf = workflow;
    this.settings = store.getSettings();
    const st = gemini.status(this.settings);
    const engine = opts.engine && opts.engine !== 'auto' ? opts.engine : st.engine;
    this.loc = gemini.locateGemini(this.settings);
    this.abort = new AbortController();
    this.inFlight = 0;
    this.children = new Set();
    const parent = opts.parent || null;
    this.state = {
      id: runId(),
      workflowId: workflow.id,
      workflowName: workflow.name,
      workflowRev: workflow.rev,
      status: 'running',
      engine,
      trigger: opts.trigger || 'manual', // manual | api | cli | schedule | workflow | foreach
      label: opts.label || '',
      scheduleId: opts.scheduleId || null,
      parentRunId: parent ? parent.runId : null,
      parentNodeId: parent ? parent.nodeId : null,
      depth: parent ? parent.depth : 0,
      rootWorkflowId: parent ? parent.rootWorkflowId : workflow.id, // workflow of the outermost run

      input: String(opts.input ?? ''),
      vars: opts.vars && typeof opts.vars === 'object' ? opts.vars : {},
      startedAt: new Date().toISOString(),
      endedAt: null,
      nodes: {},
      result: null,
      outputs: {},
      error: null,
    };
    for (const n of workflow.nodes) {
      this.state.nodes[n.id] = { name: n.name, type: n.type, status: 'pending', output: '', error: null, log: [], tools: [], children: [], startedAt: null, endedAt: null };
    }
    this.done = new Promise((resolve) => { this._resolve = resolve; });
  }

  // ----- events -----
  ev(e) { this.emit('event', e); }
  patch(nodeId, patch) {
    Object.assign(this.state.nodes[nodeId], patch);
    this.ev({ type: 'node', nodeId, patch });
  }
  log(nodeId, level, text) {
    if (!text) return;
    const ns = this.state.nodes[nodeId];
    const entry = { t: Date.now(), level, text: String(text).slice(0, 4000) };
    if (ns.log.length < 500) ns.log.push(entry);
    this.ev({ type: 'log', nodeId, entry });
  }
  chunk(nodeId, text) {
    const ns = this.state.nodes[nodeId];
    if (ns.output.length < MAX_OUTPUT) ns.output += text;
    this.ev({ type: 'chunk', nodeId, text });
  }

  cancel() {
    if (this.state.status !== 'running' || this.cancelled) return;
    this.cancelled = true;
    this.abort.abort();
    for (const c of this.children) c.cancel();
    dropWaiters(this);
    this.schedule();
  }

  // ----- scheduling -----
  start() {
    active.set(this.state.id, this);
    try { store.saveRun(this.state); } catch {}
    this.ev({ type: 'run_start', run: this.state });
    bus.emit('run_started', this);
    if (!this.wf.nodes.length) this.fail('The workflow has no blocks.');
    else if (findCycle(this.wf)) this.fail('The workflow contains a loop. Connections must flow in one direction.');
    else this.schedule();
    return this;
  }
  fail(msg) {
    this.state.error = msg;
    for (const id of Object.keys(this.state.nodes)) this.state.nodes[id].status = 'skipped';
    this.finish('error');
  }

  incoming(nodeId) { return this.wf.edges.filter((e) => e.to === nodeId); }
  node(id) { return this.wf.nodes.find((n) => n.id === id); }

  schedule() {
    if (this.state.status !== 'running') return;
    const st = this.state.nodes;
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.wf.nodes) {
        if (st[n.id].status !== 'pending') continue;
        if (this.cancelled) { this.patch(n.id, { status: 'cancelled' }); changed = true; continue; }
        const inc = this.incoming(n.id);
        if (!inc.every((e) => TERMINAL.has(st[e.from].status))) continue;
        if (inc.some((e) => st[e.from].status === 'error' || st[e.from].status === 'cancelled')) {
          this.patch(n.id, { status: 'skipped', error: 'An upstream block failed.' });
          changed = true;
          continue;
        }
        const live = inc.filter((e) => st[e.from].status === 'done' && (this.node(e.from).type !== 'condition' || st[e.from].branch === e.fromPort));
        if (inc.length && !live.length) { this.patch(n.id, { status: 'skipped' }); changed = true; continue; }
        this.launch(n, live);
        changed = true;
      }
    }
    if (!this.inFlight && Object.values(st).every((s) => TERMINAL.has(s.status))) {
      const anyErr = Object.values(st).some((s) => s.status === 'error');
      this.finish(this.cancelled ? 'cancelled' : anyErr ? 'error' : 'done');
    }
  }

  // What a block receives: every live connection separately (ctx.ins, used by
  // {{in.name}}) plus the merged text of the ones marked "part of {{input}}".
  inputsFor(liveEdges) {
    const seen = new Set();
    const ins = [];
    const edges = [...liveEdges].sort((a, b) => { const x = this.node(a.from), y = this.node(b.from); return x.y - y.y || x.x - y.x; });
    for (const e of edges) {
      if (seen.has(e.from)) continue;
      seen.add(e.from);
      const src = this.node(e.from);
      ins.push({ alias: String(e.alias || '').trim(), name: src.name, text: this.state.nodes[src.id].output, include: e.include !== false });
    }
    const inc = ins.filter((i) => i.include);
    const input = inc.length === 1 ? inc[0].text : inc.map((i) => `### ${i.alias || i.name}\n${i.text.trim()}`).join('\n\n');
    return { input, ins };
  }

  launch(node, liveEdges) {
    this.inFlight++;
    this.patch(node.id, { status: 'queued' });
    const heavy = node.type === 'agent' || node.type === 'shell';
    (async () => {
      let held = false;
      try {
        if (heavy) held = await acquire(this);
        if (this.cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true });
        this.patch(node.id, { status: 'running', startedAt: new Date().toISOString() });
        const extra = await this.exec(node, this.inputsFor(liveEdges));
        this.patch(node.id, { status: 'done', endedAt: new Date().toISOString(), output: this.state.nodes[node.id].output, ...(extra || {}) });
      } catch (e) {
        this.patch(node.id, { status: e.cancelled ? 'cancelled' : 'error', error: e.message, endedAt: new Date().toISOString() });
      } finally {
        if (held) release();
        this.inFlight--;
        this.schedule();
      }
    })();
  }

  finish(status) {
    const s = this.state;
    s.status = status;
    s.endedAt = new Date().toISOString();
    const doneOf = (pred) => this.wf.nodes.filter((n) => pred(n) && s.nodes[n.id].status === 'done').sort((a, b) => a.y - b.y || a.x - b.x);
    let finals = doneOf((n) => n.type === 'output');
    if (!finals.length) finals = doneOf((n) => !this.wf.edges.some((e) => e.from === n.id));
    for (const n of finals) s.outputs[n.name] = s.nodes[n.id].output;
    s.result = finals.length === 1 ? s.nodes[finals[0].id].output : finals.map((n) => `### ${n.name}\n${s.nodes[n.id].output.trim()}`).join('\n\n');
    if (status === 'error' && !s.error) {
      s.error = Object.values(s.nodes).filter((n) => n.status === 'error').map((n) => `${n.name}: ${n.error}`).join('\n');
    }
    try { store.saveRun(s); } catch {}
    this.ev({ type: 'run_end', status, result: s.result, error: s.error, endedAt: s.endedAt });
    bus.emit('run_finished', this);
    setTimeout(() => active.delete(s.id), 10 * 60 * 1000).unref();
    this._resolve(s);
  }

  // ----- templates -----
  render(tpl, node, ctx) {
    const s = this.state;
    const now = new Date();
    const extra = ctx.extra || {};
    const warn = (msg) => this.log(node.id, 'warn', msg);
    const fromText = (whole, text, pathArr) => {
      if (!pathArr) return text;
      const v = dig(extractJson(text), pathArr);
      if (v === undefined) { warn(`${whole}: no such JSON value.`); return ''; }
      return asText(v);
    };
    return String(tpl).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, key) => {
      if (key === 'input' || key === 'inputs') return ctx.input;
      if (key in extra) return String(extra[key]);
      if (key.startsWith('item.') && 'item' in extra) {
        const { path: p } = splitJsonKey(key);
        const v = dig(extra.itemValue, p || key.slice(5).split('.'));
        if (v === undefined) { warn(`${whole}: the item has no such field.`); return ''; }
        return asText(v);
      }
      if (key.startsWith('in.')) {
        const { base, path: p } = splitJsonKey(key.slice(3));
        const want = base.trim().toLowerCase();
        const hit = ctx.ins.find((i) => i.alias.toLowerCase() === want) || ctx.ins.find((i) => i.name.trim().toLowerCase() === want);
        if (!hit) { warn(`${whole}: no connected input is named "${base}". Available: ${ctx.ins.map((i) => i.alias || i.name).join(', ') || 'none'}.`); return ''; }
        return fromText(whole, hit.text, p);
      }
      if (key === 'workflow.input') return s.input;
      if (key === 'run.id') return s.id;
      if (key === 'date') return now.toISOString().slice(0, 10);
      if (key === 'time') return now.toISOString().slice(11, 19).replace(/:/g, '-');
      if (key.startsWith('vars.')) return String(s.vars[key.slice(5)] ?? '');
      const byName = (name) => this.wf.nodes.find((n) => n.name.trim().toLowerCase() === name.trim().toLowerCase());
      let target = byName(key);
      let jsonPath = null;
      if (!target) { const k = splitJsonKey(key); if (k.path) { target = byName(k.base); jsonPath = k.path; } }
      if (!target) { warn(`Unknown placeholder ${whole} left as-is.`); return whole; }
      const ts = s.nodes[target.id];
      if (ts.status !== 'done') { warn(`${whole}: block "${target.name}" has not produced output (connect it upstream of this block).`); return ''; }
      return fromText(whole, ts.output, jsonPath);
    });
  }

  // ----- block implementations -----
  async exec(node, ctx) {
    const cfg = node.config || {};
    const set = (text) => { this.state.nodes[node.id].output = String(text); };
    const tpl = (t, fallback = '{{input}}') => this.render(t && String(t).trim() ? t : fallback, node, ctx);
    switch (node.type) {
      case 'input': {
        const v = cfg.key ? this.state.vars[cfg.key] : this.state.input;
        set(v !== undefined && String(v) !== '' ? v : cfg.defaultValue || '');
        return;
      }
      case 'merge':
        set(tpl(cfg.template));
        return;
      case 'condition': {
        const subject = tpl(cfg.source);
        const value = String(cfg.value ?? '');
        const cs = !!cfg.caseSensitive;
        const a = cs ? subject : subject.toLowerCase();
        const b = cs ? value : value.toLowerCase();
        let ok;
        switch (cfg.mode || 'contains') {
          case 'not_contains': ok = !a.includes(b); break;
          case 'equals': ok = a.trim() === b.trim(); break;
          case 'regex': ok = new RegExp(value, cs ? '' : 'i').test(subject); break;
          case 'not_empty': ok = subject.trim() !== ''; break;
          default: ok = a.includes(b);
        }
        set(ctx.input);
        this.log(node.id, 'info', `Condition is ${ok} → "${ok ? 'true' : 'false'}" branch`);
        return { branch: ok ? 'true' : 'false' };
      }
      case 'output': {
        const text = tpl(cfg.template);
        set(text);
        if (String(cfg.filePath || '').trim()) {
          let file = this.render(cfg.filePath.trim(), node, ctx);
          if (!path.isAbsolute(file)) file = path.join((this.wf.defaults.cwd || '').trim() || store.DIRS.outputs, file);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          cfg.append ? fs.appendFileSync(file, text + '\n') : fs.writeFileSync(file, text);
          this.log(node.id, 'info', 'Wrote ' + file);
          return { file };
        }
        return;
      }
      case 'shell':
        return this.execShell(node, ctx.input);
      case 'agent':
        return this.execAgent(node, tpl(cfg.prompt));
      case 'workflow': {
        const s = await this.runChild(node, cfg.workflowId, tpl(cfg.input), this.childVars(node, ctx, cfg.vars), 'workflow', '');
        set(s.result || '');
        return;
      }
      case 'foreach':
        return this.execForEach(node, ctx);
      default:
        throw new Error('Unknown block type: ' + node.type);
    }
  }

  childVars(node, ctx, text) {
    return gemini.envLines(this.render(String(text || ''), node, ctx));
  }

  // Starts another workflow as a child run and waits for it.
  startChild(node, workflowId, input, vars, trigger, label) {
    const depth = (this.state.depth || 0) + 1;
    if (depth > MAX_DEPTH) throw new Error(`Nesting limit reached (${MAX_DEPTH} levels). A workflow is probably calling itself without a Condition that stops it.`);
    const self = !workflowId || workflowId === '__self__';
    const wf = store.getWorkflow(self ? this.wf.id : workflowId);
    if (!wf) throw new Error(self ? 'This workflow is no longer saved.' : 'The workflow this block points to no longer exists. Pick another one.');
    const child = new Run(wf, { input, vars: { ...this.state.vars, ...vars }, engine: this.state.engine, trigger, label, parent: { runId: this.state.id, nodeId: node.id, depth, rootWorkflowId: this.state.rootWorkflowId } });
    this.children.add(child);
    const ns = this.state.nodes[node.id];
    const entry = { runId: child.state.id, workflowId: wf.id, workflowName: wf.name, label, status: 'running' };
    if (ns.children.length < 500) ns.children.push(entry);
    this.ev({ type: 'child', nodeId: node.id, child: entry });
    child.done.then((s) => {
      this.children.delete(child);
      entry.status = s.status;
      this.ev({ type: 'child', nodeId: node.id, child: entry });
    });
    child.start();
    return child;
  }
  async runChild(node, workflowId, input, vars, trigger, label) {
    const child = this.startChild(node, workflowId, input, vars, trigger, label);
    const s = await child.done;
    if (s.status === 'cancelled') throw Object.assign(new Error('Cancelled'), { cancelled: this.cancelled });
    if (s.status !== 'done') throw new Error(`Workflow "${s.workflowName}" failed (run ${s.id}):\n${s.error || 'unknown error'}`);
    return s;
  }

  async execForEach(node, ctx) {
    const cfg = node.config || {};
    const ns = this.state.nodes[node.id];
    const source = this.render(cfg.source && cfg.source.trim() ? cfg.source : '{{input}}', node, ctx);
    let items = splitItems(source, cfg);
    const max = Math.max(1, Math.min(500, Number(cfg.maxItems) || 50));
    if (items.length > max) {
      this.log(node.id, 'warn', `Found ${items.length} items; only the first ${max} are processed (raise "Maximum items" to change this).`);
      items = items.slice(0, max);
    }
    this.patch(node.id, { items: items.length });
    if (!items.length) { this.log(node.id, 'info', 'Nothing to iterate: the list is empty.'); return; }
    const itemCtx = (item, i) => ({ ...ctx, extra: { item: asText(item), itemValue: item, index: i + 1, count: items.length } });
    const label = (item, i) => `${i + 1}/${items.length}: ${asText(item).replace(/\s+/g, ' ').slice(0, 60)}`;
    const inputOf = (item, i) => this.render(cfg.itemInput && cfg.itemInput.trim() ? cfg.itemInput : '{{item}}', node, itemCtx(item, i));

    if (cfg.wait === false) {
      // Fire and forget: the item runs continue on their own.
      const ids = items.map((item, i) => {
        const child = this.startChild(node, cfg.workflowId, inputOf(item, i), this.childVars(node, itemCtx(item, i), cfg.vars), 'foreach', label(item, i));
        this.children.delete(child); // not cancelled with the parent
        return child.state.id;
      });
      ns.output = `Started ${ids.length} runs:\n` + ids.join('\n');
      return;
    }

    const results = new Array(items.length);
    const conc = Math.max(1, Math.min(16, Number(cfg.concurrency) || 1));
    let next = 0;
    let stop = false;
    const worker = async () => {
      while (!stop && !this.cancelled) {
        const i = next++;
        if (i >= items.length) return;
        try {
          const s = await this.runChild(node, cfg.workflowId, inputOf(items[i], i), this.childVars(node, itemCtx(items[i], i), cfg.vars), 'foreach', label(items[i], i));
          results[i] = { ok: true, output: s.result || '' };
        } catch (e) {
          if (e.cancelled || this.cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true });
          results[i] = { ok: false, error: e.message };
          this.log(node.id, 'error', `Item ${i + 1} failed: ${e.message.split('\n').slice(0, 3).join(' ')}`);
          if (cfg.onError === 'stop') { stop = true; for (const c of this.children) if (c.state.parentNodeId === node.id) c.cancel(); }
        }
        this.patch(node.id, { progress: results.filter(Boolean).length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, items.length) }, worker));
    if (this.cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true });

    const failed = results.filter((r) => r && !r.ok).length;
    const doneCount = results.filter(Boolean).length;
    if (cfg.join === 'json') {
      ns.output = JSON.stringify(results.map((r, i) => ({ item: items[i], ...(r ? (r.ok ? { output: r.output } : { error: r.error }) : { skipped: true }) })), null, 2);
    } else if (cfg.join === 'template') {
      // Your own text per item, joined with your own separator: no headings, no JSON.
      const tplText = cfg.resultTemplate && String(cfg.resultTemplate).trim() ? cfg.resultTemplate : '{{output}}';
      const sep = String(cfg.separator ?? '\\n').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      ns.output = results.map((r, i) => (r ? this.render(tplText, node, { ...ctx, extra: { item: asText(items[i]), itemValue: items[i], index: i + 1, count: items.length, output: r.ok ? r.output.trim() : '', error: r.ok ? '' : r.error } }) : null))
        .filter((t) => t !== null && (cfg.skipEmpty === false || t.trim() !== '')).join(sep);
    } else {
      ns.output = results.map((r, i) => (r ? `### Item ${i + 1}: ${asText(items[i]).replace(/\s+/g, ' ').slice(0, 80)}\n${r.ok ? r.output.trim() : 'FAILED: ' + r.error}` : null)).filter(Boolean).join('\n\n');
    }
    if (cfg.onError === 'stop' && failed) throw new Error(`Stopped after item failure (${doneCount} of ${items.length} items attempted, ${failed} failed).`);
    if (failed === items.length) throw new Error(`All ${failed} items failed. First error: ${results.find((r) => r && !r.ok).error}`);
    if (failed) this.log(node.id, 'warn', `${failed} of ${items.length} items failed; the rest completed.`);
    return { failed };
  }

  execShell(node, inputText) {
    const cfg = node.config || {};
    const command = String(cfg.command || '').trim();
    if (!command) throw new Error('No command set.');
    const cwd = String(cfg.cwd || '').trim() || gemini.projectDirOf(this.wf);
    const timeoutMs = (Number(cfg.timeoutSec) || DEFAULT_SHELL_TIMEOUT) * 1000;
    this.patch(node.id, { command });
    return new Promise((resolve, reject) => {
      // The command text is fixed by the workflow author; upstream output only ever
      // arrives on stdin, never spliced into the command line.
      const child = spawnTree(command, [], { shell: true, cwd, env: { ...process.env, WF_RUN_ID: this.state.id } });
      let stderr = '';
      let reason = null;
      const stop = (why) => { reason = why; killTree(child); };
      const onAbort = () => stop('Cancelled');
      const timer = setTimeout(() => stop(`Timed out after ${timeoutMs / 1000}s`), timeoutMs);
      this.abort.signal.addEventListener('abort', onAbort);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => this.chunk(node.id, d));
      child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); this.log(node.id, 'stderr', d.trimEnd()); });
      const end = (err) => { clearTimeout(timer); this.abort.signal.removeEventListener('abort', onAbort); err ? reject(err) : resolve(); };
      child.on('error', (e) => end(e));
      child.on('close', (code) => {
        if (reason) return end(Object.assign(new Error(reason), { cancelled: reason === 'Cancelled' }));
        if (code !== 0) return end(new Error(`Command exited with code ${code}${stderr.trim() ? ': ' + stderr.trim().slice(-800) : ''}`));
        end();
      });
      child.stdin.on('error', () => {});
      child.stdin.end(inputText);
    });
  }

  async execAgent(node, prompt) {
    const cfg = node.config || {};
    if (!prompt.trim()) throw new Error('The prompt is empty. Write a prompt or connect an upstream block.');
    const mock = this.state.engine === 'mock';
    if (!mock && !this.loc) throw new Error('Gemini CLI was not found. Install it (npm i -g @google/gemini-cli) or set its path in Settings.');
    const retries = Math.max(0, Math.min(5, Number(cfg.retries) || 0));
    const timeoutMs = (Number(cfg.timeoutSec) || DEFAULT_AGENT_TIMEOUT) * 1000;
    const resume = cfg.session === 'resume';
    const ns = this.state.nodes[node.id];
    const tools = new Map();

    const onEvent = (e) => {
      if (e.kind === 'chunk') this.chunk(node.id, e.text);
      else if (e.kind === 'log') this.log(node.id, e.level, e.text);
      else if (e.kind === 'init') this.patch(node.id, { model: e.model, sessionId: e.sessionId });
      else if (e.kind === 'tool_use') {
        const t = { id: e.id, name: e.name, parameters: e.parameters, status: 'running' };
        tools.set(e.id, t);
        if (ns.tools.length < 300) ns.tools.push(t);
        this.ev({ type: 'tool', nodeId: node.id, tool: t });
      } else if (e.kind === 'tool_result') {
        const t = tools.get(e.id) || { id: e.id, name: '?' };
        Object.assign(t, { status: e.status, output: e.output, error: e.error });
        this.ev({ type: 'tool', nodeId: node.id, tool: t });
      }
    };

    for (let attempt = 0; ; attempt++) {
      const sessionId = resume && !mock ? gemini.getSession(this.wf.id, node.id) : null;
      const plan = gemini.buildInvocation(this.wf, node, prompt, this.settings, { sessionId });
      ns.output = '';
      this.patch(node.id, { command: plan.display, cwd: plan.cwd, attempt: attempt + 1, output: '' });
      try {
        let res;
        if (mock) res = await gemini.runMock(node, plan, { onEvent, signal: this.abort.signal });
        else {
          gemini.materialize(plan);
          res = await gemini.runGemini(this.loc, plan, { onEvent, signal: this.abort.signal, timeoutMs });
        }
        if (resume && res.sessionId) gemini.setSession(this.wf.id, node.id, res.sessionId);
        return { stats: res.stats };
      } catch (e) {
        if (e.cancelled || attempt >= retries) throw e;
        this.log(node.id, 'warn', `Attempt ${attempt + 1} failed (${e.message.split('\n')[0]}). Retrying…`);
      }
    }
  }
}

function startRun(workflow, opts) {
  return new Run(workflow, opts).start();
}
function getActive(id) {
  return active.get(id) || null;
}
function listActive() {
  return [...active.values()].filter((r) => r.state.status === 'running');
}

module.exports = { startRun, getActive, listActive, bus, findCycle, splitItems, MAX_DEPTH };
