'use strict';
/* Gemini CLI Workflow Studio — browser editor. Plain DOM, no framework, no build step. */

const TYPES = {
  input: { label: 'Input', icon: '⇥', desc: 'Text the workflow starts with', doc: 'input' },
  agent: { label: 'Gemini agent', icon: '✦', desc: 'Headless Gemini CLI run with its own prompt, context and tools', doc: 'gemini-agent' },
  merge: { label: 'Merge', icon: '⊕', desc: 'Combine several outputs with a template (no model)', doc: 'merge' },
  condition: { label: 'Condition', icon: '◇', desc: 'Send the flow down a true or false branch', doc: 'condition' },
  workflow: { label: 'Workflow', icon: '▣', desc: 'Run another saved workflow and use its result', doc: 'workflow' },
  foreach: { label: 'For each', icon: '↻', desc: 'Split a list and run a workflow once per item', doc: 'for-each' },
  shell: { label: 'Shell command', icon: '❯', desc: 'Run a command; input arrives on stdin', doc: 'shell-command' },
  output: { label: 'Output', icon: '⇤', desc: 'Final result; can be written to a file', doc: 'output' },
};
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
const MODELS = ['auto', 'pro', 'flash', 'flash-lite', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-pro-preview'];
const IS_WIN = /Windows/.test(navigator.userAgent); // the server runs on this same computer
const CLIENT = Math.random().toString(36).slice(2);
const S = { list: [], wf: null, sel: null, view: { x: 40, y: 30, z: 1 }, run: null, es: null, tab: 'run', status: null, dirty: false, saving: false, open: new Set(['exec', 'inputs']), runsScope: 'this', runsChildren: false, active: [] };

// ---------- tiny helpers ----------
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
let toastTimer;
// A short message; optionally with one action button, e.g. toast('Saved', { label: 'Open', run: fn }).
function toast(msg, action) {
  const t = $('#toast');
  t.replaceChildren(h('span', null, msg), action ? h('button', { class: 'small', onclick: () => { t.hidden = true; action.run(); } }, action.label) : null);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action ? 7000 : 3200);
}
// A modal yes/no question. Resolves true when the user confirms.
function confirmBox(title, text, okLabel = 'OK', danger = false) {
  const d = $('#confirmDlg');
  return new Promise((resolve) => {
    let answer = false;
    const ok = h('button', { class: danger ? 'danger' : 'primary', onclick: () => { answer = true; d.close(); } }, okLabel);
    d.replaceChildren(h('h2', null, title), h('p', null, text),
      h('div', { class: 'btnrow end' }, h('button', { onclick: () => d.close() }, 'Cancel'), ok));
    d.onclose = () => resolve(answer);
    d.showModal();
    ok.focus();
  });
}
// What the user is looking at, for the assistant.
window.studioContext = () => {
  const n = S.wf && S.sel && S.sel.kind === 'node' ? nodeById(S.sel.id) : null;
  return {
    workflowId: S.wf && S.wf.id, workflowName: S.wf && S.wf.name,
    blockId: n && n.id, blockName: n && n.name, blockType: n && n.type,
    runId: S.run && S.run.workflowId === (S.wf && S.wf.id) ? S.run.id : undefined, runStatus: S.run && S.run.status,
  };
};
const uid = (p) => p + '_' + Math.random().toString(36).slice(2, 10);
const nodeById = (id) => S.wf.nodes.find((n) => n.id === id);
const wfName = (id) => (id === '__self__' || !id ? null : (S.list.find((w) => w.id === id) || {}).name);
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const secs = (a, b) => {
  if (!a) return '';
  const s = (new Date(b || Date.now()) - new Date(a)) / 1000;
  return s < 90 ? s.toFixed(1) + 's' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
};
const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—');

// ---------- persistence (autosave on every change) ----------
let saveTimer;
function changed() {
  S.dirty = true;
  paintSaveState();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}
async function save() {
  clearTimeout(saveTimer);
  if (!S.wf || !S.dirty) return;
  if (S.saving) { saveTimer = setTimeout(save, 150); return; }
  S.saving = true;
  S.dirty = false;
  const id = S.wf.id;
  try {
    const r = await api('PUT', '/api/workflows/' + id, { ...S.wf, client: CLIENT });
    if (S.wf && S.wf.id === id) { S.wf.rev = r.rev; S.wf.updatedAt = r.updatedAt; }
    S.saveError = null;
    const item = S.list.find((w) => w.id === id);
    if (item && item.name !== S.wf.name) { item.name = S.wf.name; paintList(); }
  } catch (e) {
    S.dirty = true;
    S.saveError = e.message;
    saveTimer = setTimeout(save, 3000);
  }
  S.saving = false;
  paintSaveState();
}
async function flush() {
  while (S.dirty || S.saving) { await save(); if (S.saving) await new Promise((r) => setTimeout(r, 60)); }
}
function paintSaveState() {
  const el = $('#saveState');
  el.className = 'save-state' + (S.saveError ? ' error' : S.dirty ? ' dirty' : '');
  el.textContent = S.saveError ? 'Save failed — retrying' : S.dirty || S.saving ? 'Saving…' : 'Saved';
  el.title = S.saveError || (S.wf && S.wf.updatedAt ? 'Last saved ' + new Date(S.wf.updatedAt).toLocaleTimeString() : '');
}

async function loadList() {
  S.list = await api('GET', '/api/workflows');
  paintList();
}
function paintList() {
  const sel = $('#wfSelect');
  sel.replaceChildren(...S.list.map((w) => h('option', { value: w.id }, w.name)));
  if (S.wf) sel.value = S.wf.id;
}
async function openWorkflow(id) {
  await flush();
  closeRunStream();
  S.wf = await api('GET', '/api/workflows/' + id);
  S.sel = null;
  S.run = null;
  ls.set('gcw.last', id);
  $('#runInput').value = ls.get('gcw.input.' + id) || '';
  $('#runVars').value = ls.get('gcw.vars.' + id) || '';
  paintList();
  renderCanvas();
  fitView();
  renderInspector();
  renderDock(true);
  paintSaveState();
}
async function createWorkflow(base) {
  await flush();
  const wf = await api('POST', '/api/workflows', base || {
    name: 'New workflow',
    nodes: [
      { id: uid('n'), type: 'input', name: 'Input', x: 60, y: 140, config: { ...DEFAULTS.input } },
      { id: uid('n'), type: 'agent', name: 'Agent', x: 340, y: 140, config: { ...DEFAULTS.agent } },
    ],
    edges: [],
  });
  await loadList();
  await openWorkflow(wf.id);
  if (!base) {
    S.wf.edges.push({ id: uid('e'), from: S.wf.nodes[0].id, fromPort: 'out', to: S.wf.nodes[1].id });
    renderCanvas();
    changed();
  }
}

// ---------- canvas ----------
const wrap = $('#canvasWrap');
const world = $('#world');
const nodesEl = $('#nodes');
const edgesEl = $('#edges');
const SVGNS = 'http://www.w3.org/2000/svg';

function applyView() {
  const v = S.view;
  world.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`;
  wrap.style.backgroundPosition = `${v.x}px ${v.y}px`;
  wrap.style.backgroundSize = `${20 * v.z}px ${20 * v.z}px`;
}
function fitView() {
  const ns = S.wf.nodes;
  const r = wrap.getBoundingClientRect();
  if (!ns.length || !r.width) { S.view = { x: 40, y: 30, z: 1 }; return applyView(); }
  const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y));
  const x1 = Math.max(...ns.map((n) => n.x + 214)), y1 = Math.max(...ns.map((n) => n.y + 90));
  const z = Math.max(0.3, Math.min(1, (r.width - 80) / (x1 - x0), (r.height - 80) / (y1 - y0)));
  S.view = { z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z };
  applyView();
}
function zoomAt(factor, cx, cy) {
  const v = S.view;
  const z = Math.max(0.25, Math.min(2, v.z * factor));
  v.x = cx - ((cx - v.x) / v.z) * z;
  v.y = cy - ((cy - v.y) / v.z) * z;
  v.z = z;
  applyView();
}
function toWorld(e) {
  const r = wrap.getBoundingClientRect();
  return { x: (e.clientX - r.left - S.view.x) / S.view.z, y: (e.clientY - r.top - S.view.y) / S.view.z };
}

const targetLabel = (id) => (!id ? 'no workflow chosen' : id === '__self__' ? 'this workflow' : `"${wfName(id) || 'missing workflow'}"`);
function summary(n) {
  const c = n.config;
  switch (n.type) {
    case 'input': return c.key ? `variable "${c.key}"` : 'workflow input';
    case 'agent': return `${c.model || 'default model'} · ${c.approvalMode || 'auto_edit'}${c.session === 'resume' ? ' · resumes session' : ''} — ${(c.prompt || '').replace(/\s+/g, ' ').slice(0, 70)}`;
    case 'merge': return (c.template || '{{input}}').replace(/\s+/g, ' ').slice(0, 80);
    case 'condition': return c.mode === 'not_empty' ? 'input is not empty' : `${(c.mode || 'contains').replace('_', ' ')} "${c.value || ''}"`;
    case 'workflow': return 'runs ' + targetLabel(c.workflowId);
    case 'foreach': return `each item → ${targetLabel(c.workflowId)}${c.wait === false ? ' (no wait)' : ` · ${c.concurrency || 1} at a time`}`;
    case 'shell': return c.command || 'no command set';
    case 'output': return c.filePath ? 'writes ' + c.filePath : 'final result';
    default: return '';
  }
}
function nodeEl(n) {
  const t = TYPES[n.type] || { icon: '?', label: n.type };
  const ports = [];
  if (n.type !== 'input') ports.push(h('div', { class: 'port in' }));
  if (n.type === 'condition') ports.push(h('div', { class: 'port out t', 'data-port': 'true', 'data-label': 'true' }), h('div', { class: 'port out f', 'data-port': 'false', 'data-label': 'false' }));
  else if (n.type !== 'output') ports.push(h('div', { class: 'port out', 'data-port': 'out', title: 'Drag to another block to connect' }));
  return h('div', { class: 'node', 'data-id': n.id, 'data-type': n.type, style: `left:${n.x}px;top:${n.y}px` },
    h('div', { class: 'nhead' }, h('span', { class: 'ico' }, t.icon), h('span', { class: 'nname' }, n.name), h('span', { class: 'nstat' })),
    h('div', { class: 'nbody' }, summary(n)),
    h('div', { class: 'nfoot', hidden: true }),
    ports);
}
function renderCanvas() {
  nodesEl.replaceChildren(...S.wf.nodes.map(nodeEl));
  $('#emptyHint').hidden = S.wf.nodes.length > 0;
  paintSelection();
  renderEdges();
  paintRun();
}
function refreshNode(id) {
  const n = nodeById(id);
  const el = nodesEl.querySelector(`[data-id="${id}"]`);
  if (!n || !el) return;
  $('.nname', el).textContent = n.name;
  $('.nbody', el).textContent = summary(n);
  renderEdges();
}
function portPos(nodeId, port) {
  const el = nodesEl.querySelector(`[data-id="${nodeId}"]`);
  const n = nodeById(nodeId);
  if (!el || !n) return null;
  const p = port === 'in' ? $('.port.in', el) : el.querySelector(`.port.out[data-port="${port}"]`) || $('.port.out', el);
  if (!p) return { x: n.x + (port === 'in' ? 0 : el.offsetWidth), y: n.y + el.offsetHeight / 2 };
  return { x: n.x + p.offsetLeft + p.offsetWidth / 2, y: n.y + p.offsetTop + p.offsetHeight / 2 };
}
function curve(a, b) {
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
}
function renderEdges() {
  const kids = [];
  for (const e of S.wf.edges) {
    const a = portPos(e.from, e.fromPort), b = portPos(e.to, 'in');
    if (!a || !b) continue;
    const g = document.createElementNS(SVGNS, 'g');
    g.dataset.edge = e.id;
    const cls = [];
    if (S.sel && S.sel.kind === 'edge' && S.sel.id === e.id) cls.push('sel');
    if (e.include === false) cls.push('named');
    if (S.run) {
      const fs = S.run.nodes[e.from], ts = S.run.nodes[e.to];
      if (fs && ts) {
        const branchOff = fs.branch && fs.branch !== e.fromPort;
        if (fs.status === 'done' && !branchOff && (ts.status === 'running' || ts.status === 'queued')) cls.push('live');
        if (fs.status === 'skipped' || (fs.status === 'done' && branchOff)) cls.push('dead');
      }
    }
    g.setAttribute('class', cls.join(' '));
    for (const c of ['wire', 'hit']) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', curve(a, b));
      p.setAttribute('class', c);
      g.append(p);
    }
    if (e.alias) {
      const t = document.createElementNS(SVGNS, 'text');
      t.setAttribute('x', (a.x + b.x) / 2);
      t.setAttribute('y', (a.y + b.y) / 2 - 6);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('class', 'elabel');
      t.textContent = e.alias;
      g.append(t);
    }
    kids.push(g);
  }
  edgesEl.replaceChildren(...kids);
}
function paintSelection() {
  for (const el of nodesEl.children) el.classList.toggle('sel', !!S.sel && S.sel.kind === 'node' && S.sel.id === el.dataset.id);
}
function select(sel) {
  S.sel = sel;
  paintSelection();
  renderEdges();
  renderInspector();
  if (S.tab === 'block') renderDock();
}

function addNode(type, pos) {
  const r = wrap.getBoundingClientRect();
  const p = pos || { x: (r.width / 2 - S.view.x) / S.view.z - 107 + (Math.random() * 60 - 30), y: (r.height / 2 - S.view.y) / S.view.z - 40 + (Math.random() * 60 - 30) };
  let name = TYPES[type].label, i = 2;
  while (S.wf.nodes.some((n) => n.name.toLowerCase() === name.toLowerCase())) name = `${TYPES[type].label} ${i++}`;
  const n = { id: uid('n'), type, name, x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10, config: { ...DEFAULTS[type] } };
  S.wf.nodes.push(n);
  renderCanvas();
  select({ kind: 'node', id: n.id });
  changed();
}
function reaches(from, target) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop();
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of S.wf.edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}
function connect(from, fromPort, to) {
  const target = nodeById(to);
  if (!target || from === to) return;
  if (target.type === 'input') return toast('Input blocks cannot receive connections.');
  if (S.wf.edges.some((e) => e.from === from && e.fromPort === fromPort && e.to === to)) return;
  if (reaches(to, from)) return toast('That connection would create a loop. To repeat work, use a For each block.');
  S.wf.edges.push({ id: uid('e'), from, fromPort, to });
  renderEdges();
  if (S.sel && S.sel.kind === 'node' && S.sel.id === to) renderInspector();
  changed();
}
function deleteSelection() {
  if (!S.sel) return;
  if (S.sel.kind === 'node') {
    S.wf.nodes = S.wf.nodes.filter((n) => n.id !== S.sel.id);
    S.wf.edges = S.wf.edges.filter((e) => e.from !== S.sel.id && e.to !== S.sel.id);
  } else S.wf.edges = S.wf.edges.filter((e) => e.id !== S.sel.id);
  S.sel = null;
  renderCanvas();
  renderInspector();
  changed();
}

// pointer interactions: drag block, draw connection, pan
let drag = null;
wrap.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('#zoomCtl')) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  const port = e.target.closest('.port.out');
  const nEl = e.target.closest('.node');
  const edge = e.target.closest('[data-edge]');
  if (port && nEl) {
    const temp = document.createElementNS(SVGNS, 'path');
    temp.setAttribute('class', 'temp');
    edgesEl.append(temp);
    drag = { kind: 'link', from: nEl.dataset.id, port: port.dataset.port, temp };
  } else if (nEl) {
    const n = nodeById(nEl.dataset.id);
    if (!S.sel || S.sel.id !== n.id) select({ kind: 'node', id: n.id });
    drag = { kind: 'node', n, el: nodesEl.querySelector(`[data-id="${n.id}"]`), sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false };
  } else if (edge) {
    return select({ kind: 'edge', id: edge.dataset.edge });
  } else {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.x, oy: S.view.y, moved: false };
    wrap.classList.add('panning');
  }
  wrap.setPointerCapture(e.pointerId);
});
wrap.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
  if (drag.kind === 'node') {
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag.moved = true;
    drag.n.x = Math.round((drag.ox + dx / S.view.z) / 10) * 10;
    drag.n.y = Math.round((drag.oy + dy / S.view.z) / 10) * 10;
    drag.el.style.left = drag.n.x + 'px';
    drag.el.style.top = drag.n.y + 'px';
    renderEdges();
  } else if (drag.kind === 'pan') {
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    S.view.x = drag.ox + dx;
    S.view.y = drag.oy + dy;
    applyView();
  } else if (drag.kind === 'link') {
    const a = portPos(drag.from, drag.port);
    drag.temp.setAttribute('d', curve(a, toWorld(e)));
    if (!drag.temp.isConnected) edgesEl.append(drag.temp);
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const tEl = over && over.closest('.node');
    for (const el of nodesEl.children) el.classList.toggle('drop', el === tEl && el.dataset.id !== drag.from);
  }
});
function endDrag(e) {
  if (!drag) return;
  const d = drag;
  drag = null;
  wrap.classList.remove('panning');
  if (d.kind === 'node' && d.moved) changed();
  if (d.kind === 'pan' && !d.moved && S.sel) select(null);
  if (d.kind === 'link') {
    d.temp.remove();
    for (const el of nodesEl.children) el.classList.remove('drop');
    const over = e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY);
    const tEl = over && over.closest('.node');
    if (tEl) connect(d.from, d.port, tEl.dataset.id);
  }
}
wrap.addEventListener('pointerup', endDrag);
wrap.addEventListener('pointercancel', endDrag);
wrap.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = wrap.getBoundingClientRect();
  zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
wrap.addEventListener('dragover', (e) => e.preventDefault());
wrap.addEventListener('drop', (e) => {
  e.preventDefault();
  const type = e.dataTransfer.getData('text/plain');
  if (TYPES[type]) { const p = toWorld(e); addNode(type, { x: p.x - 107, y: p.y - 30 }); }
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog, #docs')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); }
  if (e.key === 'Escape' && S.sel) select(null);
});
$('#zoomIn').onclick = () => { const r = wrap.getBoundingClientRect(); zoomAt(1.2, r.width / 2, r.height / 2); };
$('#zoomOut').onclick = () => { const r = wrap.getBoundingClientRect(); zoomAt(1 / 1.2, r.width / 2, r.height / 2); };
$('#zoomFit').onclick = fitView;

$('#paletteList').append(...Object.entries(TYPES).map(([type, t]) =>
  h('button', { class: 'pal', draggable: 'true', style: `--c:var(--c-${type})`, onclick: () => addNode(type), ondragstart: (e) => e.dataTransfer.setData('text/plain', type) },
    h('span', { class: 'ico' }, t.icon), h('span', null, h('b', null, t.label), h('small', null, t.desc)))));
document.body.append(h('datalist', { id: 'models' }, MODELS.map((m) => h('option', { value: m }))));

// ---------- inspector ----------
// A form control bound to obj[key]; edits save automatically.
function field(label, obj, key, o = {}) {
  const after = () => { changed(); if (o.node) refreshNode(o.node.id); if (o.rerender) renderInspector(); if (o.onchange) o.onchange(); };
  let input;
  if (o.type === 'checkbox') {
    const get = () => (o.invert ? obj[key] === false : o.defaultOn ? obj[key] !== false : !!obj[key]);
    input = h('input', { type: 'checkbox', checked: get(), onchange: (e) => { obj[key] = o.invert ? !e.target.checked : e.target.checked; after(); } });
    return h('label', { class: 'check' }, input, h('span', null, label, o.hint ? h('div', { class: 'hint' }, o.hint) : null));
  }
  if (o.type === 'select') {
    input = h('select', { onchange: (e) => { obj[key] = e.target.value; after(); } }, o.options.map(([v, l]) => h('option', { value: v }, l)));
    input.value = obj[key] ?? o.options[0][0];
  } else if (o.type === 'textarea') {
    input = h('textarea', { rows: o.rows || 4, placeholder: o.placeholder, spellcheck: 'false', 'data-tpl': o.tpl, value: obj[key] ?? '', oninput: (e) => { obj[key] = e.target.value; after(); } });
  } else {
    input = h('input', { type: o.type === 'number' ? 'number' : 'text', placeholder: o.placeholder, list: o.list, min: o.min, step: o.step, spellcheck: 'false', 'data-tpl': o.tpl, value: obj[key] ?? '',
      oninput: (e) => { obj[key] = o.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value; after(); } });
  }
  const hint = o.hint || o.validate ? h('div', { class: 'hint' }, (o.validate && o.validate(obj[key])) || o.hint) : null;
  if (o.validate) input.addEventListener('input', () => hint.replaceChildren(o.validate(obj[key]) || o.hint || ''));
  return h('label', null, label, input, hint);
}
function section(key, title, ...kids) {
  return h('details', { open: S.open.has(key), ontoggle: (e) => { if (e.target !== e.currentTarget) return; e.target.open ? S.open.add(key) : S.open.delete(key); } }, h('summary', null, title), h('div', { class: 'dbody' }, kids));
}
function checklist(node, key, items, emptyText) {
  const cfg = node.config;
  if (!items.length) return h('p', { class: 'empty' }, emptyText);
  return items.map((it) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: (cfg[key] || []).includes(it.id), onchange: (e) => {
      const set = new Set(cfg[key] || []);
      e.target.checked ? set.add(it.id) : set.delete(it.id);
      cfg[key] = [...set];
      changed();
    } }),
    h('span', null, h('b', null, it.name || '(unnamed)'), it.description ? h('div', { class: 'hint' }, it.description) : null)));
}
function jsonHint(text) {
  if (!String(text || '').trim()) return null;
  try { JSON.parse(text); return null; } catch (e) { return h('span', { class: 'err' }, 'Not valid JSON yet: ' + e.message); }
}

// Placeholder chips: click inserts at the cursor of the last template field used.
let lastTpl = null;
$('#inspector').addEventListener('focusin', (e) => { if (e.target.matches('[data-tpl]')) lastTpl = e.target; });
function insertPlaceholder(text) {
  const box = $('#inspector');
  const el = lastTpl && box.contains(lastTpl) ? lastTpl : $('[data-tpl]', box);
  if (!el) return toast('This block has no template field.');
  const s = el.selectionStart ?? el.value.length, e2 = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, s) + text + el.value.slice(e2);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  el.selectionStart = el.selectionEnd = s + text.length;
}
const chip = (text, title) => h('button', { class: 'chip', type: 'button', title: title || 'Insert into the template', onmousedown: (e) => e.preventDefault(), onclick: () => insertPlaceholder(text) }, text);
const edgeRef = (e) => '{{in.' + ((e.alias || '').trim() || nodeById(e.from).name) + '}}';

// One row per incoming connection: name it, choose whether it is part of {{input}}.
function inputsSection(n, extraChips = []) {
  const inc = S.wf.edges.filter((e) => e.to === n.id);
  const rows = inc.map((e) => {
    const src = nodeById(e.from);
    // The placeholder follows the name as it is typed.
    const ref = h('button', { class: 'chip', type: 'button', title: 'Insert into the template', onmousedown: (ev) => ev.preventDefault(), onclick: () => insertPlaceholder(edgeRef(e)) }, edgeRef(e));
    const upd = () => { ref.textContent = edgeRef(e); };
    return h('div', { class: 'inrow' },
      h('div', { class: 'inhead' }, h('b', null, src.name), e.fromPort !== 'out' ? h('span', { class: 'muted' }, ` (${e.fromPort})`) : null, h('span', { class: 'spacer' }), ref),
      h('div', { class: 'row' },
        h('input', { type: 'text', placeholder: 'name (default: ' + src.name + ')', value: e.alias || '', spellcheck: 'false', title: 'Short name for this input', oninput: (ev) => { e.alias = ev.target.value.trim(); upd(); renderEdges(); changed(); } }),
        h('label', { class: 'check tight', title: 'Untick to keep this input out of {{input}} and use it only by name' },
          h('input', { type: 'checkbox', checked: e.include !== false, onchange: (ev) => { e.include = ev.target.checked; renderEdges(); changed(); } }), h('span', null, 'in {{input}}'))));
  });
  return section('inputs', `Inputs (${inc.length})`,
    inc.length
      ? [h('p', { class: 'hint' }, 'Each connection is available on its own. Click a placeholder to insert it where your cursor is.'), rows]
      : h('p', { class: 'empty' }, 'Nothing is connected to this block yet. Drag from another block\'s right dot onto this one.'),
    h('div', { class: 'chips' }, chip('{{input}}', 'All inputs ticked "in {{input}}", merged'), chip('{{workflow.input}}', 'The text the run was started with'), chip('{{vars.KEY}}'), chip('{{date}}'), chip('{{run.id}}'), extraChips),
    h('p', { class: 'hint' }, 'Also: {{Block name}} for any earlier block, and .json.field on any of them, e.g. {{in.user.json.email}}.'));
}

function workflowSelect(c, n, hint) {
  return field('Workflow to run', c, 'workflowId', { type: 'select', node: n, rerender: true, hint,
    options: [['', '— choose —'], ...S.list.filter((w) => w.id !== S.wf.id).map((w) => [w.id, w.name]), ['__self__', 'This workflow (calls itself)']] });
}
const openTarget = (c) => (c.workflowId && c.workflowId !== '__self__' && wfName(c.workflowId)
  ? h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: () => openWorkflow(c.workflowId) }, 'Open that workflow →')) : null);

// ---------- Gemini environment: project folders and detected capabilities ----------
const Env = { cache: new Map(), projects: null };
async function loadProjects() {
  try { Env.projects = await api('GET', '/api/projects'); } catch { Env.projects = { default: '', known: [] }; }
}
const effectiveProjectDir = () => (S.wf && S.wf.defaults.cwd) || (Env.projects ? Env.projects.default : '') || 'Gemini default folder';
const rerenderInspectorSoon = debounce(() => { if (!$('#inspector').contains(document.activeElement)) renderInspector(); }, 50);
/** Detected skills / sub-agents / MCP servers / extensions for a folder; null while loading. */
function envFor(dir) {
  const key = dir || '';
  const v = Env.cache.get(key);
  if (v && !(v instanceof Promise)) return v;
  if (!v) {
    Env.cache.set(key, api('GET', '/api/environment' + (dir ? '?dir=' + encodeURIComponent(dir) : ''))
      .then((d) => { Env.cache.set(key, d); rerenderInspectorSoon(); return d; })
      .catch(() => { Env.cache.delete(key); }));
  }
  return null;
}
function refreshEnv() {
  Env.cache.clear();
  loadProjects().then(renderInspector);
  toast('Rescanned your Gemini environment.');
}

// A folder chooser: automatic default, folders Gemini knows about, or a typed path.
function dirPicker(obj, key, o) {
  const known = (Env.projects && Env.projects.known) || [];
  const v = String(obj[key] || '');
  const isKnown = known.some((p) => p.path === v);
  const sel = h('select', null,
    h('option', { value: '' }, o.autoLabel),
    known.length ? h('optgroup', { label: 'Folders known to Gemini CLI' }, known.map((p) => h('option', { value: p.path, title: p.source }, `${p.name} — ${p.path}`))) : null,
    h('option', { value: '__custom__' }, 'Custom path…'));
  const custom = h('input', { type: 'text', placeholder: IS_WIN ? 'C:\\path\\to\\folder' : '/path/to/folder', spellcheck: 'false', value: isKnown ? '' : v });
  const status = h('div', { class: 'hint' }, o.hint || '');
  sel.value = !v ? '' : isKnown ? v : '__custom__';
  custom.hidden = sel.value !== '__custom__';
  const check = debounce(async (p) => {
    if (!p) return status.replaceChildren(o.hint || '');
    const r = await api('GET', '/api/projects?check=' + encodeURIComponent(p)).catch(() => null);
    status.replaceChildren(r && r.exists === false ? h('span', { class: 'warn' }, 'This folder does not exist on this computer.') : o.hint || '');
  }, 400);
  const set = (val) => { obj[key] = val; changed(); Env.cache.delete(val); if (o.onchange) o.onchange(); };
  sel.onchange = () => {
    if (sel.value === '__custom__') { custom.hidden = false; custom.focus(); return; }
    custom.hidden = true;
    set(sel.value);
  };
  custom.oninput = debounce(() => { obj[key] = custom.value.trim(); changed(); check(obj[key]); }, 300);
  custom.onchange = () => { if (o.onchange) o.onchange(); };
  if (!sel.value || sel.value !== '__custom__') check('');
  else check(v);
  return h('label', null, o.label, sel, custom, status);
}

// One list of detected items: ticked = available to this block, unticked = switched off.
function detectedList(n, items, key, emptyText) {
  const cfg = n.config;
  if (!items.length) return h('p', { class: 'empty' }, emptyText);
  return items.map((it) => h('label', { class: 'check', title: it.source },
    h('input', { type: 'checkbox', checked: !(cfg[key] || []).includes(it.name), onchange: (e) => {
      const set = new Set(cfg[key] || []);
      e.target.checked ? set.delete(it.name) : set.add(it.name);
      cfg[key] = [...set];
      changed();
    } }),
    h('span', null, h('b', null, it.name), h('span', { class: 'src' }, it.source), it.description || it.summary ? h('div', { class: 'hint' }, it.description || it.summary) : null)));
}

function capsSection(n) {
  const c = n.config;
  const lib = S.wf.library;
  const dir = c.workspace !== 'directory' ? S.wf.defaults.cwd : c.cwd || S.wf.defaults.cwd;
  const d = envFor(dir);
  const det = (title, key, list, empty, note) => [h('h4', null, title), note ? h('p', { class: 'hint' }, note) : null, d ? detectedList(n, list, key, empty) : h('p', { class: 'empty' }, 'Detecting…')];
  return section('caps', 'Sub-agents, skills, MCP',
    h('div', { class: 'capshead' }, h('span', { class: 'muted' }, 'Detected in your Gemini environment' + (d && d.projectDir ? ' and the project folder' : '')), h('button', { class: 'small', title: 'Scan again', onclick: refreshEnv }, '↻ Rescan')),
    h('p', { class: 'hint' }, 'Everything listed is available to this agent automatically. Untick an item to block it for this block only.'),
    det('Sub-agents', 'disabledAgents', d ? d.subagents : [], 'None found.'),
    det('Skills', 'disabledSkills', d ? d.skills : [], 'None found in ~/.gemini/skills, the project or extensions.'),
    det('MCP servers', 'disabledMcp', d ? d.mcpServers : [], 'None configured in your Gemini settings, the project or extensions.'),
    det('Extensions', 'disabledExtensions', d ? d.extensions : [], 'No extensions installed.'),
    h('h4', { class: 'sep' }, 'From this workflow\'s library'),
    h('p', { class: 'hint' }, 'Extra items defined for this workflow (click the empty canvas to edit the library). Tick to give them to this block.'),
    h('h4', null, 'Sub-agents'), checklist(n, 'subagents', lib.subagents, 'None defined.'),
    h('h4', null, 'Skills'), checklist(n, 'skills', lib.skills, 'None defined.'),
    h('h4', null, 'MCP servers'), checklist(n, 'mcpServers', lib.mcpServers, 'None defined.'),
    field('Use only the library MCP servers ticked here', c, 'onlySelectedMcp', { type: 'checkbox', hint: '--allowed-mcp-server-names. Hides every detected MCP server from this block.' }));
}

// Read-only overview of the environment, shown in the workflow settings.
function envOverview() {
  const d = envFor(S.wf.defaults.cwd);
  if (!d) return h('p', { class: 'empty' }, 'Detecting…');
  const row = (label, list) => h('div', { class: 'envrow' }, h('b', null, `${label} (${list.length})`), list.length ? h('div', { class: 'hint' }, list.map((x) => x.name).join(', ')) : h('div', { class: 'hint' }, 'none'));
  return [
    row('Sub-agents', d.subagents), row('Skills', d.skills), row('MCP servers', d.mcpServers), row('Extensions', d.extensions),
    h('p', { class: 'hint' }, `Read from ${d.geminiDir}${d.projectDir ? ' and ' + d.projectDir : ''}. Switch items off per agent block under "Sub-agents, skills, MCP".`),
    h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: refreshEnv }, '↻ Rescan')),
  ];
}

function renderInspector() {
  const box = $('#inspector');
  const keep = box.scrollTop;
  if (!S.wf) return box.replaceChildren();
  if (S.sel && S.sel.kind === 'edge') {
    const e = S.wf.edges.find((x) => x.id === S.sel.id);
    if (!e) return box.replaceChildren();
    const a = nodeById(e.from), b = nodeById(e.to);
    const ref = h('code', null, edgeRef(e));
    box.replaceChildren(h('h3', null, 'Connection'),
      h('p', null, h('b', null, a.name), e.fromPort !== 'out' ? ` (${e.fromPort})` : '', ' → ', h('b', null, b.name)),
      field('Input name', e, 'alias', { placeholder: a.name, onchange: () => { ref.textContent = edgeRef(e); renderEdges(); }, hint: [`Inside "${b.name}" this input is `, ref, '.'] }),
      field(`Include in {{input}} of "${b.name}"`, e, 'include', { type: 'checkbox', defaultOn: true, onchange: renderEdges, hint: 'Untick to use this input only by its name. The connection is then drawn dashed.' }),
      h('div', { class: 'btnrow' }, h('button', { class: 'danger-ghost', onclick: deleteSelection }, 'Delete connection')));
    return;
  }
  const n = S.sel && S.sel.kind === 'node' ? nodeById(S.sel.id) : null;
  box.replaceChildren(...(n ? nodeInspector(n) : workflowInspector()).flat(Infinity).filter(Boolean));
  box.scrollTop = keep;
}

function nodeInspector(n) {
  const c = n.config;
  const t = TYPES[n.type];
  const dup = S.wf.nodes.some((x) => x !== n && x.name.trim().toLowerCase() === n.name.trim().toLowerCase());
  const out = [
    h('div', { class: 'itype' }, h('span', { style: `color:var(--c-${n.type})` }, t.icon), t.label, h('span', { class: 'spacer' }),
      h('button', { class: 'small', title: 'Open the documentation for this block', onclick: () => openDocs('03-blocks.md', t.doc) }, '? Help')),
    field('Name', n, 'name', { node: n, hint: dup ? h('span', { class: 'warn' }, 'Another block has this name; {{' + n.name + '}} will be ambiguous.') : null }),
  ];
  const lib = S.wf.library;
  if (n.type === 'input') {
    out.push(
      field('Variable key', c, 'key', { node: n, placeholder: '(empty = the main run input)', hint: 'Leave empty to emit the run\'s input text. Set a key to emit a run variable instead.' }),
      field('Default value', c, 'defaultValue', { type: 'textarea', rows: 5, hint: 'Used when the run provides nothing.' }));
  } else if (n.type === 'agent') {
    out.push(
      field('Prompt', c, 'prompt', { type: 'textarea', rows: 9, node: n, tpl: true }),
      inputsSection(n),
      section('exec', 'Model & execution',
        field('Model', c, 'model', { node: n, list: 'models', placeholder: 'default (auto)', hint: 'Passed as --model. Aliases: auto, pro, flash, flash-lite.' }),
        field('Approval mode', c, 'approvalMode', { type: 'select', node: n, options: [
          ['auto_edit', 'auto_edit — file edits auto-approved, commands denied (default)'],
          ['yolo', 'yolo — every tool auto-approved, including commands'],
          ['default', 'default — tools that need confirmation are denied'],
          ['plan', 'plan — read-only'],
        ], hint: 'Headless runs cannot ask you anything. With yolo the agent may edit files and run commands in its folders without asking; pick plan for read-only work.' }),
        h('div', { class: 'row' },
          field('Timeout (s)', c, 'timeoutSec', { type: 'number', min: 1, placeholder: '7200 (2 h)' }),
          field('Retries', c, 'retries', { type: 'number', min: 0, placeholder: '0' }),
          field('Max turns', c, 'maxSessionTurns', { type: 'number', min: 1, placeholder: '∞' })),
        field('Run inside Gemini CLI\'s sandbox (--sandbox)', c, 'sandbox', { type: 'checkbox', hint: 'Needs Docker/Podman or a platform sandbox configured.' })),
      section('context', 'Context & memory',
        field('Workspace', c, 'workspace', { type: 'select', rerender: true, options: [['isolated', 'Isolated — private folder for this block (default)'], ['directory', 'Project directory — run inside a real folder']],
          hint: c.workspace === 'directory'
            ? 'Gemini runs in the folder below and loads that project\'s own GEMINI.md, settings, agents and skills. Block-level MCP servers, max turns and settings.json overrides are not available in this mode (the project\'s settings file is never modified); library sub-agents and skills ticked here are written into its .gemini folder.'
            : 'Gemini runs in a private folder that only holds this block\'s context, sub-agents and skills (plus the project\'s own, copied in). The workflow\'s project directory, if set, is attached with --include-directories.' }),
        c.workspace === 'directory' ? dirPicker(c, 'cwd', { label: 'Directory', autoLabel: 'Workflow\'s project directory (' + effectiveProjectDir() + ')', onchange: () => renderInspector() }) : null,
        field('Extra directories', c, 'includeDirectories', { type: 'textarea', rows: 2, placeholder: 'One absolute path per line', hint: '--include-directories' }),
        field('Context (GEMINI.md)', c, 'contextMd', { type: 'textarea', rows: 5, placeholder: 'Persistent instructions and background for this block',
          hint: c.workspace === 'directory' ? 'Sent ahead of the prompt in a <context> block, so the project\'s GEMINI.md is left untouched.' : 'Written as GEMINI.md in the block\'s private workspace.' }),
        field('Conversation', c, 'session', { type: 'select', node: n, rerender: true, options: [['fresh', 'Fresh — no memory of earlier runs'], ['resume', 'Resume — continue this block\'s previous session']], hint: 'Resume passes --resume <session id> so the block remembers earlier runs of this workflow.' }),
        c.session === 'resume' ? h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: async () => { await api('DELETE', `/api/workflows/${S.wf.id}/nodes/${n.id}/session`); toast('Session forgotten. The next run starts fresh.'); } }, 'Forget stored session')) : null,
        field('System prompt override', c, 'systemPrompt', { type: 'textarea', rows: 3, placeholder: '(empty = Gemini CLI\'s built-in system prompt)', hint: 'GEMINI_SYSTEM_MD: replaces the entire built-in system prompt, including its tool-use guidance. Prefer Context unless you need a full replacement.' })),
      capsSection(n),
      section('policy', 'Tool policy',
        field('Always allow', c, 'allowTools', { type: 'textarea', rows: 3, placeholder: '(nothing extra)\ne.g. read_file, mcp_github_*', hint: 'One tool name per line. Mostly useful when the approval mode is not yolo. Written to a policy file passed with --policy.' }),
        field('Always deny', c, 'denyTools', { type: 'textarea', rows: 2, placeholder: '(nothing is denied)', hint: 'One tool name per line. Nothing is denied by default. Denied tools are hidden from the model.' })),
      section('adv', 'Advanced',
        field('Environment variables', c, 'env', { type: 'textarea', rows: 2, placeholder: 'KEY=value' }),
        field('settings.json overrides', c, 'settingsJson', { type: 'textarea', rows: 4, placeholder: '{ "experimental": { "taskTracker": true } }', validate: jsonHint, hint: 'Any Gemini CLI setting, applied to this block only.' }),
        field('Extra CLI arguments', c, 'extraArgs', { type: 'textarea', rows: 2, placeholder: 'One argument per line' })),
      h('div', { class: 'btnrow' }, h('button', { onclick: () => previewNode(n) }, 'Preview command & files')));
  } else if (n.type === 'merge') {
    out.push(field('Template', c, 'template', { type: 'textarea', rows: 9, node: n, tpl: true, hint: 'With several inputs, {{input}} lists each under a "### name" heading.' }), inputsSection(n));
  } else if (n.type === 'condition') {
    out.push(
      field('Test', c, 'mode', { type: 'select', node: n, rerender: true, options: [['contains', 'contains'], ['not_contains', 'does not contain'], ['equals', 'equals'], ['regex', 'matches regex'], ['not_empty', 'is not empty']] }),
      c.mode === 'not_empty' ? null : field('Value', c, 'value', { node: n }),
      field('Case sensitive', c, 'caseSensitive', { type: 'checkbox' }),
      field('Text to test', c, 'source', { type: 'textarea', rows: 2, tpl: true, placeholder: '{{input}}', hint: 'Blocks on the branch that is not taken are skipped. The input passes through unchanged.' }),
      inputsSection(n));
  } else if (n.type === 'workflow') {
    out.push(
      workflowSelect(c, n, 'That workflow runs as its own run; its result becomes this block\'s output.'),
      openTarget(c),
      c.workflowId === '__self__' ? h('div', { class: 'banner' }, 'A workflow that calls itself must stop somewhere: put this block after a Condition. Nesting is capped at 8 levels.') : null,
      field('Input to send', c, 'input', { type: 'textarea', rows: 4, tpl: true, placeholder: '{{input}}', hint: 'Becomes the other workflow\'s run input (what its Input block emits).' }),
      field('Variables to send', c, 'vars', { type: 'textarea', rows: 2, tpl: true, placeholder: 'userId={{in.id}}', hint: 'KEY=value per line. Added to this run\'s variables, which are passed along too.' }),
      inputsSection(n));
  } else if (n.type === 'foreach') {
    out.push(
      workflowSelect(c, n, 'Runs once per item. Each item run is a separate run you can open from Block output.'),
      openTarget(c),
      c.workflowId === '__self__' ? h('div', { class: 'banner' }, 'Each item starts this same workflow again, which will reach this block again. Put a Condition before it so item runs take a different branch. Nesting is capped at 8 levels.') : null,
      field('Split the list by', c, 'split', { type: 'select', rerender: true, options: [
        ['auto', 'Auto — JSON array if there is one, otherwise lines'], ['lines', 'Lines'], ['json', 'JSON array'], ['delimiter', 'A separator'], ['regex', 'Regular expression matches']] }),
      c.split === 'delimiter' ? field('Separator', c, 'delimiter', { placeholder: ',', hint: 'Use \\n for a line break.' }) : null,
      c.split === 'regex' ? field('Pattern', c, 'pattern', { placeholder: '^TASK-\\d+.*$', hint: 'Every match is an item (group 1 if the pattern has one).' }) : null,
      !c.split || c.split === 'auto' || c.split === 'lines' ? field('Strip list markers (-, 1., [ ])', c, 'stripMarkers', { type: 'checkbox', defaultOn: true }) : null,
      field('Input for each item', c, 'itemInput', { type: 'textarea', rows: 3, tpl: true, placeholder: '{{item}}', hint: 'What each item run receives as its input.' }),
      h('div', { class: 'chips' }, chip('{{item}}', 'The current item'), chip('{{item.field}}', 'A field, when items are JSON objects'), chip('{{index}}', 'Position, starting at 1'), chip('{{count}}', 'Number of items')),
      section('each', 'List source & limits',
        field('Text to split', c, 'source', { type: 'textarea', rows: 2, tpl: true, placeholder: '{{input}}' }),
        h('div', { class: 'row' },
          field('At a time', c, 'concurrency', { type: 'number', min: 1, placeholder: '1', node: n }),
          field('Maximum items', c, 'maxItems', { type: 'number', min: 1, placeholder: '50' })),
        field('If an item fails', c, 'onError', { type: 'select', options: [['continue', 'Keep going with the other items'], ['stop', 'Stop and fail this block']] }),
        field('Wait for the item runs to finish', c, 'wait', { type: 'checkbox', defaultOn: true, node: n, hint: 'Untick to only start the runs. This block then outputs their run ids and the workflow moves on.' }),
        field('Variables to send', c, 'vars', { type: 'textarea', rows: 2, tpl: true, placeholder: 'taskId={{item.id}}' })),
      section('collect', 'Collected output',
        field('Format', c, 'join', { type: 'select', rerender: true, options: [['text', 'Sections — "### Item n" heading per item'], ['template', 'Template — your own text per item, no headings'], ['json', 'JSON — [{ item, output }]']] }),
        c.join === 'template' ? [
          field('Text for each item', c, 'resultTemplate', { type: 'textarea', rows: 3, tpl: true, placeholder: '{{output}}', hint: 'Written once per item, in list order. Empty = just the item run\'s result.' }),
          h('div', { class: 'chips' }, chip('{{output}}', 'The item run\'s result'), chip('{{item}}', 'The item'), chip('{{index}}'), chip('{{count}}'), chip('{{error}}', 'Error text when the item failed')),
          field('Join items with', c, 'separator', { placeholder: '\\n', hint: 'Text placed between items. \\n = new line (default), \\n\\n = blank line, or anything like ", ".' }),
          field('Leave out items whose text is empty', c, 'skipEmpty', { type: 'checkbox', defaultOn: true }),
        ] : null),
      inputsSection(n));
  } else if (n.type === 'shell') {
    out.push(
      field('Command', c, 'command', { type: 'textarea', rows: 4, node: n, placeholder: 'git diff --staged', hint: 'Runs in your system shell. {{input}} is piped to stdin and is never inserted into the command text; stdout becomes this block\'s output.' }),
      dirPicker(c, 'cwd', { label: 'Working directory', autoLabel: 'Workflow\'s project directory (' + effectiveProjectDir() + ')' }),
      field('Timeout (s)', c, 'timeoutSec', { type: 'number', min: 1, placeholder: '1800 (30 min)' }));
  } else if (n.type === 'output') {
    out.push(
      field('Template', c, 'template', { type: 'textarea', rows: 5, tpl: true, placeholder: '{{input}}' }),
      field('Write to file', c, 'filePath', { node: n, placeholder: 'reports/{{date}}-{{run.id}}.md', hint: 'Optional. Relative paths go to the project directory, or data/outputs when none is set.' }),
      field('Append instead of overwrite', c, 'append', { type: 'checkbox' }),
      inputsSection(n));
  }
  out.push(h('div', { class: 'btnrow' }, h('button', { class: 'danger-ghost', onclick: deleteSelection }, 'Delete block')));
  return out;
}

function libList(key, title, addLabel, blank, fields) {
  const items = S.wf.library[key];
  return section('lib-' + key, `${title} (${items.length})`,
    items.map((it) => h('details', { open: S.open.has(it.id), oninput: (e) => { $('summary', e.currentTarget).textContent = it.name || '(unnamed)'; }, ontoggle: (e) => { e.stopPropagation(); e.target.open ? S.open.add(it.id) : S.open.delete(it.id); } },
      h('summary', null, it.name || '(unnamed)'),
      h('div', { class: 'dbody' }, fields(it),
        h('div', { class: 'btnrow' }, h('button', { class: 'small danger-ghost', onclick: () => {
          S.wf.library[key] = items.filter((x) => x !== it);
          for (const n of S.wf.nodes) if (Array.isArray(n.config[key])) n.config[key] = n.config[key].filter((id) => id !== it.id);
          changed(); renderInspector();
        } }, 'Remove'))))),
    h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: () => { const it = { id: uid(key.slice(0, 2)), ...blank }; items.push(it); S.open.add(it.id); changed(); renderInspector(); } }, addLabel)));
}
function workflowInspector() {
  const wf = S.wf;
  const nameSync = { onchange: () => { const s = $('#wfSelect').selectedOptions[0]; if (s) s.textContent = wf.name; } };
  return [
    h('h3', null, 'Workflow'),
    field('Name', wf, 'name', nameSync),
    field('Description', wf, 'description', { type: 'textarea', rows: 2 }),
    dirPicker(wf.defaults, 'cwd', { label: 'Project directory', autoLabel: 'Auto — Gemini default folder (' + ((Env.projects && Env.projects.default) || 'home') + ')', hint: 'Agents in Project directory mode run here and shell blocks run here. Pick a folder Gemini CLI has used before, or type any path.', onchange: () => renderInspector() }),
    section('envov', 'Gemini environment', envOverview()),
    h('h3', { style: 'margin-top:18px' }, 'Library'),
    h('p', { class: 'hint' }, 'Define building blocks once, then tick them on any Gemini agent block.'),
    libList('subagents', 'Sub-agents', '+ Sub-agent', { name: 'new-agent', description: '', tools: '', model: '', prompt: '' }, (it) => [
      field('Name', it, 'name', { hint: 'Lowercase letters, numbers, hyphens. The main agent calls it as a tool, or you force it with @name in a prompt.' }),
      field('Description', it, 'description', { type: 'textarea', rows: 2, hint: 'How the main agent decides when to delegate. Say what it is expert in and when to use it.' }),
      field('System prompt', it, 'prompt', { type: 'textarea', rows: 5 }),
      field('Tools', it, 'tools', { type: 'textarea', rows: 2, placeholder: '(empty = inherit all)\nread_file\ngrep_search', hint: 'One per line. Supports *, mcp_*, mcp_<server>_*.' }),
      h('div', { class: 'row' }, field('Model', it, 'model', { list: 'models', placeholder: 'inherit' }), field('Temp.', it, 'temperature', { type: 'number', min: 0, step: 0.1, placeholder: '1' })),
      h('div', { class: 'row' }, field('Max turns', it, 'maxTurns', { type: 'number', min: 1, placeholder: '30' }), field('Timeout (min)', it, 'timeoutMins', { type: 'number', min: 1, placeholder: '10' })),
    ]),
    libList('skills', 'Skills', '+ Skill', { name: 'new-skill', description: '', body: '' }, (it) => [
      field('Name', it, 'name'),
      field('Description', it, 'description', { type: 'textarea', rows: 2, hint: 'Gemini activates the skill when a task matches this description.' }),
      field('Instructions (SKILL.md body)', it, 'body', { type: 'textarea', rows: 7 }),
    ]),
    libList('mcpServers', 'MCP servers', '+ MCP server', { name: 'my-server', config: '{\n  "command": "npx",\n  "args": ["-y", "@modelcontextprotocol/server-everything"]\n}' }, (it) => [
      field('Name', it, 'name', { hint: 'Avoid underscores (tools are exposed as mcp_<name>_<tool>).' }),
      field('Config (JSON)', it, 'config', { type: 'textarea', rows: 7, validate: jsonHint, hint: 'Same shape as one entry of mcpServers in settings.json: command/args/env/cwd, or url (SSE), or httpUrl; plus timeout, trust, includeTools, excludeTools, headers.' }),
    ]),
    h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: () => openSchedules() }, '⏱ Schedules for this workflow')),
  ];
}

// ---------- dialogs ----------
function dialog(title, ...kids) {
  const d = $('#dlg');
  d.replaceChildren(h('h2', null, title), ...kids.flat(Infinity).filter(Boolean));
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  return d;
}
const closeDialog = () => $('#dlg').close();
$('#dlg').addEventListener('close', () => { S.dlg = null; });
async function previewNode(n) {
  await flush();
  const p = await api('GET', `/api/workflows/${S.wf.id}/nodes/${n.id}/preview`);
  const close = h('div', { class: 'btnrow' }, h('button', { onclick: closeDialog }, 'Close'));
  if (p.error) return dialog('Preview: ' + n.name, h('div', { class: 'banner error' }, p.error), close);
  dialog('Preview: ' + n.name,
    h('p', { class: 'hint' }, 'Exactly what this block runs. Nothing is written until the workflow runs with the Gemini CLI engine.'),
    h('h4', null, 'Command'), h('pre', null, p.command),
    h('h4', null, 'Working directory'), h('pre', null, p.cwd),
    h('h4', null, 'Environment added'), h('pre', null, Object.entries(p.env).map(([k, v]) => `${k}=${v}`).join('\n')),
    p.sessionId ? [h('h4', null, 'Resuming session'), h('pre', null, p.sessionId)] : null,
    p.notes.length ? h('p', { class: 'hint' }, p.notes.join(' ')) : null,
    h('h4', null, 'stdin (prompt, placeholders not yet filled)'), h('pre', null, p.stdin),
    p.files.map((f) => [h('h4', null, f.path), h('pre', null, f.content)]),
    close);
}
// A plain form control bound to form[key] (used in dialogs; nothing autosaves).
function formField(form, label, key, o = {}) {
  const set = (v) => { form[key] = v; if (o.onchange) o.onchange(); };
  if (o.type === 'checkbox') {
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!form[key], onchange: (e) => set(e.target.checked) }), h('span', null, label, o.hint ? h('div', { class: 'hint' }, o.hint) : null));
  }
  const input = o.options
    ? h('select', { onchange: (e) => set(e.target.value) }, o.options.map(([v, l]) => h('option', { value: v }, l)))
    : o.rows ? h('textarea', { rows: o.rows, placeholder: o.placeholder, spellcheck: 'false', oninput: (e) => set(e.target.value) })
    : h('input', { type: o.type || 'text', min: o.min, placeholder: o.placeholder, oninput: (e) => set(e.target.value) });
  input.value = form[key] ?? '';
  return h('label', null, label, input, o.hint ? h('div', { class: 'hint' }, o.hint) : null);
}
async function openSettings() {
  const [st, set] = await Promise.all([api('GET', '/api/status'), api('GET', '/api/settings')]);
  S.status = st;
  paintEngine();
  const form = { engine: set.engine, geminiPath: set.geminiPath, defaultModel: set.defaultModel, maxConcurrency: set.maxConcurrency, assistantModel: set.assistantModel || '', assistantApproval: set.assistantApproval || 'auto_edit', envText: Object.entries(set.env).map(([k, v]) => `${k}=${v}`).join('\n') };
  dialog('Gemini CLI & settings',
    h('div', { class: 'kv' },
      h('span', null, 'CLI: ', h('b', null, st.found ? `found${st.version ? ' v' + st.version : ''}` : 'not found')),
      h('span', null, 'Auth: ', h('b', null, st.auth.length ? st.auth.join(', ') : 'none detected')),
      h('span', null, 'Engine in use: ', h('b', null, st.engine))),
    st.found ? h('p', { class: 'hint' }, st.path) : h('div', { class: 'banner' }, 'Gemini CLI was not found. Install it with "npm install -g @google/gemini-cli", or point to it below.'),
    st.authWarning ? h('div', { class: 'banner' }, st.authWarning) : null,
    st.found && !st.auth.length && !st.authWarning ? h('div', { class: 'banner' }, 'No authentication detected, so runs use the mock engine (simulated text, no model). To run for real, add GEMINI_API_KEY below (keys: aistudio.google.com/app/apikey), set the Vertex AI variables, or sign in with a company Code Assist account by running "gemini" in a terminal. Personal Google accounts no longer work.') : null,
    formField(form, 'Engine', 'engine', { options: [['auto', 'Auto — Gemini CLI when installed and authenticated, otherwise mock'], ['gemini', 'Gemini CLI'], ['mock', 'Mock — simulated responses, no model called']] }),
    formField(form, 'Gemini CLI path', 'geminiPath', { placeholder: '(auto-detect: ./node_modules, then PATH)', hint: 'Path to the gemini executable, its gemini.js, or the package folder.' }),
    h('div', { class: 'row' }, formField(form, 'Default model', 'defaultModel', { placeholder: '(CLI default)' }), formField(form, 'Max parallel agents', 'maxConcurrency', { type: 'number', min: 1, hint: 'Across all runs at once.' })),
    h('h4', null, 'Assistant'),
    h('div', { class: 'row' }, formField(form, 'Assistant model', 'assistantModel', { placeholder: '(same as default model)' }), formField(form, 'Assistant approval mode', 'assistantApproval', { options: [['auto_edit', 'auto_edit — edits, plus the studio tool (default)'], ['yolo', 'yolo — acts without asking, including commands'], ['plan', 'plan — read-only, cannot save workflows']] })),
    formField(form, 'Environment for Gemini CLI', 'envText', { rows: 4, placeholder: 'GEMINI_API_KEY=...\nGOOGLE_GENAI_USE_VERTEXAI=true\nGOOGLE_CLOUD_PROJECT=...', hint: 'KEY=value per line. Stored in data/settings.json on this machine; saved values are shown masked and kept unless you change them.' }),
    h('div', { class: 'btnrow' },
      h('button', { class: 'primary', onclick: async () => {
        await api('PUT', '/api/settings', { engine: form.engine, geminiPath: form.geminiPath.trim(), defaultModel: form.defaultModel.trim(), maxConcurrency: Number(form.maxConcurrency) || 4, assistantModel: form.assistantModel.trim(), assistantApproval: form.assistantApproval, env: parseVars(form.envText, true) });
        closeDialog();
        await refreshStatus();
        toast('Settings saved.');
      } }, 'Save'),
      h('button', { onclick: closeDialog }, 'Cancel'),
      h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => { closeDialog(); openDocs('10-settings-and-authentication.md'); } }, '? Help')));
}
async function refreshStatus() {
  S.status = await api('GET', '/api/status');
  paintEngine();
}
function paintEngine() {
  const st = S.status;
  if (!st) return;
  $('#engineDot').className = 'dot ' + st.engine;
  $('#engineLabel').textContent = st.engine === 'gemini' ? `Gemini CLI${st.version ? ' ' + st.version : ''}` : 'Mock engine';
  $('#btnSettings').title = st.engine === 'mock' ? 'Runs are simulated — no model is called. Click to configure Gemini CLI.' : 'Gemini CLI status and settings';
}

// ---------- schedules ----------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
async function openSchedules() {
  S.dlg = 'schedules';
  const list = await api('GET', '/api/schedules');
  if (S.dlg !== 'schedules') return;
  const act = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message); } openSchedules(); };
  dialog('Schedules',
    h('p', { class: 'hint' }, 'Workflows that start by themselves. Schedules fire only while the studio server (node server.js) is running, using this computer\'s clock. Runs missed while it was off are not replayed.'),
    list.length ? h('table', { class: 'hist' },
      h('tr', null, ['On', 'Name', 'Workflow', 'Repeats', 'Next run', 'Last run', ''].map((t) => h('th', null, t))),
      list.map((s) => h('tr', null,
        h('td', null, h('input', { type: 'checkbox', checked: s.enabled, title: 'Enable or pause', onchange: act(() => api('PUT', '/api/schedules/' + s.id, { enabled: !s.enabled })) })),
        h('td', null, h('b', null, s.name)),
        h('td', null, s.workflowName),
        h('td', null, s.description),
        h('td', null, s.enabled ? when(s.nextRunAt) : 'paused'),
        h('td', null, s.lastRunAt ? [when(s.lastRunAt), ' ', h('span', { class: 'pill ' + s.lastStatus, title: s.lastError || '' }, s.lastStatus)] : 'never'),
        h('td', { class: 'actions' },
          h('button', { class: 'small', onclick: act(async () => { await api('POST', `/api/schedules/${s.id}/run`); toast('Started.'); }) }, 'Run now'),
          s.lastRunId ? h('button', { class: 'small', onclick: () => { closeDialog(); viewRun(s.lastRunId); } }, 'View last') : null,
          h('button', { class: 'small', onclick: () => editSchedule(s) }, 'Edit'),
          h('button', { class: 'small danger-ghost', onclick: act(async () => { if (await confirmBox('Delete this schedule?', `"${s.name}" will stop starting runs. Runs it already started are kept.`, 'Delete schedule', true)) await api('DELETE', '/api/schedules/' + s.id); }) }, 'Delete')))))
      : h('p', { class: 'empty' }, 'No schedules yet.'),
    h('div', { class: 'btnrow' },
      h('button', { class: 'primary', onclick: () => editSchedule(null) }, '+ New schedule'),
      h('button', { onclick: closeDialog }, 'Close'),
      h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => { closeDialog(); openDocs('08-schedules.md'); } }, '? Help')));
}
function editSchedule(s) {
  S.dlg = 'schedule-edit';
  const f = s ? { ...s, days: [...(s.days || [])] } : { name: '', workflowId: S.wf ? S.wf.id : '', kind: 'interval', every: 10, unit: 'minutes', time: '09:00', days: [1], cron: '0 9 * * 1-5', input: '', vars: '', engine: '', overlap: 'skip', enabled: true };
  f.every = f.every || 10; f.unit = f.unit || 'minutes'; f.time = f.time || '09:00'; f.cron = f.cron || '0 9 * * 1-5'; if (!f.days.length) f.days = [1];
  const err = h('div', { class: 'banner error', hidden: true });
  const rule = h('div');
  const paintRule = () => rule.replaceChildren(...[
    f.kind === 'interval' ? h('div', { class: 'row' }, formField(f, 'Every', 'every', { type: 'number', min: 1 }), formField(f, 'Unit', 'unit', { options: [['minutes', 'minutes'], ['hours', 'hours'], ['days', 'days']] })) : null,
    f.kind === 'weekly' ? h('label', null, 'On these days', h('div', { class: 'days' }, DAYS.map((d, i) => h('label', { class: 'check tight' },
      h('input', { type: 'checkbox', checked: f.days.includes(i), onchange: (e) => { f.days = e.target.checked ? [...f.days, i] : f.days.filter((x) => x !== i); } }), h('span', null, d))))) : null,
    f.kind === 'daily' || f.kind === 'weekly' ? formField(f, 'At', 'time', { type: 'time' }) : null,
    f.kind === 'cron' ? formField(f, 'Cron expression', 'cron', { placeholder: '*/15 9-17 * * 1-5', hint: 'minute hour day-of-month month day-of-week. Example: "*/15 9-17 * * 1-5" = every 15 minutes, 9:00–17:59, Monday to Friday.' }) : null,
  ].filter(Boolean));
  paintRule();
  dialog(s ? 'Edit schedule' : 'New schedule',
    err,
    h('div', { class: 'row' }, formField(f, 'Name', 'name', { placeholder: 'Morning triage' }), formField(f, 'Workflow', 'workflowId', { options: S.list.map((w) => [w.id, w.name]) })),
    formField(f, 'Repeats', 'kind', { onchange: paintRule, options: [['interval', 'Every N minutes / hours / days'], ['daily', 'Every day at a time'], ['weekly', 'On chosen weekdays at a time'], ['cron', 'Cron expression']] }),
    rule,
    formField(f, 'Input', 'input', { rows: 3, placeholder: 'Text the workflow is started with (may be empty)' }),
    formField(f, 'Variables', 'vars', { rows: 2, placeholder: 'KEY=value per line' }),
    h('div', { class: 'row' },
      formField(f, 'Engine', 'engine', { options: [['', 'Use setting'], ['gemini', 'Gemini CLI'], ['mock', 'Mock']] }),
      formField(f, 'If the previous run is still going', 'overlap', { options: [['skip', 'Skip this time'], ['allow', 'Start another run anyway']] })),
    formField(f, 'Enabled', 'enabled', { type: 'checkbox' }),
    h('div', { class: 'btnrow' },
      h('button', { class: 'primary', onclick: async () => {
        const body = { name: f.name.trim() || 'Schedule', workflowId: f.workflowId, kind: f.kind, every: Number(f.every), unit: f.unit, time: f.time, days: f.days, cron: f.cron, input: f.input, vars: f.vars, engine: f.engine, overlap: f.overlap, enabled: f.enabled };
        try { await api(s ? 'PUT' : 'POST', '/api/schedules' + (s ? '/' + s.id : ''), body); openSchedules(); }
        catch (e) { err.textContent = e.message; err.hidden = false; $('#dlg').scrollTop = 0; }
      } }, 'Save'),
      h('button', { onclick: openSchedules }, 'Back')));
}

// ---------- running ----------
function parseVars(text, trim) {
  const vars = {};
  for (const l of String(text).split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0) vars[l.slice(0, i).trim()] = trim ? l.slice(i + 1).trim() : l.slice(i + 1); }
  return vars;
}
function closeRunStream() {
  if (S.es) { S.es.close(); S.es = null; }
}
async function startRun() {
  if (!S.wf) return;
  await flush();
  const input = $('#runInput').value;
  ls.set('gcw.input.' + S.wf.id, input);
  ls.set('gcw.vars.' + S.wf.id, $('#runVars').value);
  try {
    const r = await api('POST', `/api/workflows/${S.wf.id}/run`, { input, vars: parseVars($('#runVars').value), engine: $('#runEngine').value || undefined, trigger: 'manual' });
    watchRun(r.runId);
    if (S.tab === 'trigger') setTab('run');
  } catch (e) {
    toast('Could not start: ' + e.message);
  }
}
function watchRun(runId) {
  closeRunStream();
  const es = (S.es = new EventSource(`/api/runs/${runId}/events`));
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    const run = S.run;
    if (e.type === 'snapshot') S.run = e.run;
    else if (!run || !run.nodes[e.nodeId] && e.nodeId) return;
    else if (e.type === 'node') Object.assign(run.nodes[e.nodeId], e.patch);
    else if (e.type === 'chunk') run.nodes[e.nodeId].output += e.text;
    else if (e.type === 'log') run.nodes[e.nodeId].log.push(e.entry);
    else if (e.type === 'tool' || e.type === 'child') {
      const key = e.type === 'tool' ? 'tools' : 'children', item = e.tool || e.child, idKey = e.type === 'tool' ? 'id' : 'runId';
      const list = (run.nodes[e.nodeId][key] = run.nodes[e.nodeId][key] || []);
      const i = list.findIndex((t) => t[idKey] === item[idKey]);
      i >= 0 ? (list[i] = item) : list.push(item);
    } else if (e.type === 'run_end') {
      Object.assign(run, { status: e.status, result: e.result, error: e.error, endedAt: e.endedAt });
      closeRunStream();
    }
    schedulePaint();
  };
  es.onerror = () => { if (S.run && S.run.status !== 'running') closeRunStream(); };
}
// Show any run (past or live, any workflow) in the editor.
async function viewRun(id) {
  let run;
  try { run = await api('GET', '/api/runs/' + id); } catch (e) { return toast('That run is no longer stored.'); }
  if (!S.wf || run.workflowId !== S.wf.id) {
    if (!S.list.some((w) => w.id === run.workflowId)) return toast('The workflow of that run was deleted.');
    await openWorkflow(run.workflowId);
  }
  closeRunStream();
  S.run = run;
  if (run.status === 'running') watchRun(id);
  paintRun(); renderEdges(); setTab('run');
}
let paintQueued = false;
function schedulePaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => { paintQueued = false; paintRun(); renderEdges(); renderDock(); });
}
function paintRun() {
  const run = S.run && S.wf && S.run.workflowId === S.wf.id ? S.run : null;
  for (const el of nodesEl.children) {
    const ns = run && run.nodes[el.dataset.id];
    el.className = el.className.replace(/\bst-\w+/g, '').trim();
    const stat = $('.nstat', el), foot = $('.nfoot', el);
    if (!ns || ns.status === 'pending') { stat.textContent = ''; foot.hidden = true; continue; }
    el.classList.add('st-' + ns.status);
    stat.textContent = ns.status === 'done' ? '✓ ' + secs(ns.startedAt, ns.endedAt) : ns.status === 'error' ? '✕ error'
      : ns.status === 'running' && ns.items ? `${ns.progress || 0}/${ns.items}` : ns.status;
    const text = ns.error && ns.status === 'error' ? ns.error : ns.output;
    foot.hidden = !text;
    foot.textContent = ns.status === 'running' ? (text || '').trim().slice(-90) : (text || '').trim().slice(0, 110);
  }
  $('#btnCancel').hidden = !(run && run.status === 'running');
  $('#runStatus').textContent = run ? `${run.status}${run.engine === 'mock' ? ' · mock' : ''} · ${secs(run.startedAt, run.endedAt)}` : '';
}
const refreshActive = debounce(async () => {
  try { S.active = await api('GET', '/api/runs/active'); } catch { return; }
  const top = S.active.filter((r) => !r.parentRunId).length;
  const b = $('#activeBadge');
  b.hidden = !S.active.length;
  b.textContent = `● ${top || S.active.length} running`;
  b.title = `${S.active.length} run(s) in progress, including nested ones. Click to manage.`;
  if (S.tab === 'runs') loadRuns();
}, 250);

// ---------- dock ----------
function setTab(tab) {
  S.tab = tab;
  for (const b of $('#dockTabs').querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const t of ['run', 'block', 'runs', 'trigger']) $('#tab-' + t).hidden = t !== tab;
  if (window.Panels) Panels.ensureOpen('dock');
  renderDock(true);
}
// Replace content but keep the reader's scroll position (stick to bottom while streaming).
function fill(box, kids) {
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  const top = box.scrollTop;
  box.replaceChildren(...kids.flat(Infinity).filter(Boolean));
  box.scrollTop = atBottom && S.run && S.run.status === 'running' ? box.scrollHeight : top;
}
const TRIGGERS = { manual: 'Run button', api: 'HTTP', cli: 'Terminal', schedule: 'Schedule', workflow: 'Workflow block', foreach: 'For each item' };
function renderDock(tabChanged) {
  const run = S.run;
  if (S.tab === 'run') {
    const box = $('#runResult');
    if (!run) return fill(box, [h('p', { class: 'empty' }, 'Press Run to execute this workflow. You can press it again while a run is in progress: every run is independent, and the Runs tab lists them all.')]);
    fill(box, [
      run.engine === 'mock' ? h('div', { class: 'banner' }, 'Mock engine: these are simulated responses that echo each prompt. No model was called. Configure Gemini CLI from the engine button at the top right.') : null,
      run.error ? h('div', { class: 'banner error' }, run.error) : null,
      h('div', { class: 'kv' }, h('span', null, 'Run ', h('b', null, run.id)), h('span', null, 'Status ', h('b', null, run.status)), h('span', null, 'Started ', h('b', null, new Date(run.startedAt).toLocaleTimeString())),
        h('span', null, 'Started by ', h('b', null, TRIGGERS[run.trigger] || run.trigger || 'Run button'), run.label ? ` (${run.label})` : ''),
        run.parentRunId ? h('button', { class: 'small', onclick: () => viewRun(run.parentRunId) }, '↑ Open parent run') : null),
      run.status === 'running' ? h('p', { class: 'empty' }, 'Running… ' + Object.values(run.nodes).filter((n) => n.status === 'running').map((n) => n.name).join(', ')) : null,
      run.status !== 'running' ? [h('h4', null, 'Result'), h('pre', null, run.result || '(no output)')] : null,
      run.input ? [h('h4', null, 'Input of this run'), h('pre', { class: 'cmd' }, run.input.slice(0, 2000))] : null,
    ]);
  } else if (S.tab === 'block') {
    const box = $('#tab-block');
    const n = S.sel && S.sel.kind === 'node' ? nodeById(S.sel.id) : null;
    if (!n) return fill(box, [h('p', { class: 'empty' }, 'Select a block on the canvas to see what it did in the run being viewed.')]);
    const ns = run && run.nodes[n.id];
    if (!ns) return fill(box, [h('p', { class: 'empty' }, `"${n.name}" has not run yet.`)]);
    const kids = ns.children || [];
    fill(box, [
      h('div', { class: 'kv' }, h('span', null, h('b', null, n.name)), h('span', null, 'Status ', h('b', null, ns.status)),
        ns.startedAt ? h('span', null, 'Time ', h('b', null, secs(ns.startedAt, ns.endedAt))) : null,
        ns.model ? h('span', null, 'Model ', h('b', null, ns.model)) : null,
        ns.branch ? h('span', null, 'Branch ', h('b', null, ns.branch)) : null,
        ns.items != null ? h('span', null, 'Items ', h('b', null, `${ns.progress || 0} of ${ns.items} finished`)) : null,
        ns.attempt > 1 ? h('span', null, 'Attempt ', h('b', null, ns.attempt)) : null,
        ns.sessionId ? h('span', null, 'Session ', h('b', null, ns.sessionId)) : null,
        ns.file ? h('span', null, 'File ', h('b', null, ns.file)) : null),
      ns.error ? h('div', { class: 'banner error', style: 'margin-top:8px' }, ns.error) : null,
      ns.command ? h('pre', { class: 'cmd' }, ns.command) : null,
      kids.length ? [h('h4', null, `Runs started by this block (${kids.length})`), kids.map((k) => h('div', { class: 'tool' },
        h('span', { class: 'pill ' + k.status }, k.status), ' ', h('b', null, k.workflowName), k.label ? ' — ' + k.label : '', ' ',
        h('button', { class: 'small', onclick: () => viewRun(k.runId) }, 'Open')))] : null,
      (ns.tools || []).length ? [h('h4', null, `Tool calls (${ns.tools.length})`), ns.tools.map((t) => h('div', { class: 'tool' },
        h('span', { class: t.status === 'success' ? 'ok' : t.status === 'error' ? 'bad' : '' }, t.status === 'success' ? '✓ ' : t.status === 'error' ? '✕ ' : '… '),
        h('b', null, t.name), ' ', JSON.stringify(t.parameters || {}).slice(0, 300),
        t.error ? h('div', { class: 'bad' }, t.error.message || '') : null))] : null,
      h('h4', null, 'Output'), h('pre', null, ns.output || (ns.status === 'running' ? '…' : '(empty)')),
      ns.log.length ? [h('h4', null, 'Log'), h('div', { class: 'loglines' }, ns.log.map((l) => `[${l.level}] ${l.text}`).join('\n'))] : null,
    ]);
  } else if (S.tab === 'runs') {
    if (tabChanged) loadRuns();
  } else if (S.tab === 'trigger' && tabChanged) {
    const base = location.origin, id = S.wf.id;
    fill($('#tab-trigger'), [
      h('p', { class: 'hint' }, 'This workflow is saved as data/workflows/' + id + '.json and can be started any time, without opening the editor. To start it on a timetable, use Schedules.'),
      h('h4', null, 'Terminal (no server needed)'),
      h('pre', null, `node cli.js run "${S.wf.name}" --input "your text"\n${IS_WIN ? 'Get-Content' : 'cat'} notes.txt | node cli.js run ${id} --json`),
      h('h4', null, 'HTTP, while the studio is running (waits for the result)'),
      h('pre', null, `curl -X POST "${base}/api/workflows/${id}/run?wait=1" -H "Content-Type: application/json" -d "{\\"input\\":\\"your text\\"}"`),
      IS_WIN ? h('h4', null, 'PowerShell') : null,
      !IS_WIN ? null : h('pre', null, `Invoke-RestMethod -Method Post -Uri "${base}/api/workflows/${id}/run?wait=1" -ContentType "application/json" -Body (@{ input = "your text"; vars = @{ language = "English" } } | ConvertTo-Json)`),
      h('p', { class: 'hint' }, 'Without ?wait=1 the call returns a runId immediately; poll GET /api/runs/<runId>. The server only accepts connections from this computer.'),
      h('div', { class: 'btnrow' }, h('button', { class: 'small', onclick: () => openSchedules() }, '⏱ Schedules'), h('button', { class: 'small', onclick: () => openDocs('09-triggers-and-api.md') }, '? Full API reference')),
    ]);
  }
}
async function loadRuns() {
  const box = $('#tab-runs');
  const all = S.runsScope === 'all';
  const runs = await api('GET', `/api/runs?limit=100${all ? '' : '&workflowId=' + S.wf.id}${S.runsChildren ? '&children=1' : ''}`);
  if (S.tab !== 'runs') return;
  const live = runs.filter((r) => r.status === 'running');
  const scope = h('select', { class: 'inline', onchange: (e) => { S.runsScope = e.target.value; loadRuns(); } }, h('option', { value: 'this' }, 'This workflow'), h('option', { value: 'all' }, 'All workflows'));
  scope.value = S.runsScope;
  fill(box, [
    h('div', { class: 'toolbar' }, scope,
      h('label', { class: 'check tight' }, h('input', { type: 'checkbox', checked: S.runsChildren, onchange: (e) => { S.runsChildren = e.target.checked; loadRuns(); } }), h('span', null, 'Show nested runs')),
      h('span', { class: 'muted' }, `${live.length} running`),
      h('span', { class: 'spacer' }),
      live.length ? h('button', { class: 'small danger-ghost', onclick: async () => { if (!(await confirmBox('Stop all runs?', `This stops ${all ? 'every running workflow' : 'every running run of this workflow'}, including the runs they started.`, 'Stop all', true))) return; await api('POST', '/api/runs/cancel-all', all ? {} : { workflowId: S.wf.id }); } }, 'Stop all') : null,
      h('button', { class: 'small', onclick: loadRuns }, 'Refresh')),
    runs.length ? h('table', { class: 'hist' },
      h('tr', null, ['Status', all ? 'Workflow' : null, 'Started by', 'Started', 'Duration', 'Input', ''].filter(Boolean).map((t) => h('th', null, t))),
      runs.map((r) => h('tr', { class: S.run && S.run.id === r.id ? 'current' : '' },
        h('td', null, h('span', { class: 'pill ' + r.status, title: r.error || '' }, r.status)),
        all ? h('td', null, r.workflowName) : null,
        h('td', null, (r.parentRunId ? '↳ ' : '') + (TRIGGERS[r.trigger] || r.trigger), r.label ? h('span', { class: 'muted' }, ' ' + r.label) : null),
        h('td', null, when(r.startedAt)),
        h('td', null, secs(r.startedAt, r.endedAt)),
        h('td', { class: 'clip' }, r.input),
        h('td', { class: 'actions' },
          h('button', { class: 'small', onclick: () => viewRun(r.id) }, 'View'),
          r.status === 'running' ? h('button', { class: 'small danger-ghost', onclick: () => api('POST', `/api/runs/${r.id}/cancel`) }, 'Stop') : null))))
      : h('p', { class: 'empty' }, 'No runs yet.'),
  ]);
}

// ---------- wiring ----------
$('#dockTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
$('#btnRun').onclick = startRun;
$('#btnCancel').onclick = () => S.run && api('POST', `/api/runs/${S.run.id}/cancel`);
$('#btnSettings').onclick = openSettings;
$('#btnSchedules').onclick = () => openSchedules();
$('#btnDocs').onclick = () => openDocs();
$('#activeBadge').onclick = () => { S.runsScope = 'all'; setTab('runs'); };
$('#wfSelect').onchange = (e) => openWorkflow(e.target.value);
$('#btnNew').onclick = () => createWorkflow();
$('#btnDup').onclick = () => { const { id, rev, createdAt, updatedAt, ...copy } = JSON.parse(JSON.stringify(S.wf)); copy.name += ' (copy)'; createWorkflow(copy); };
$('#btnDel').onclick = async () => {
  if (!(await confirmBox('Delete this workflow?', `"${S.wf.name}" will be deleted together with its block workspaces and schedules. This cannot be undone.`, 'Delete workflow', true))) return;
  clearTimeout(saveTimer);
  S.dirty = false;
  await api('DELETE', '/api/workflows/' + S.wf.id);
  S.wf = null;
  await loadList();
  S.list.length ? openWorkflow(S.list[0].id) : createWorkflow();
};
window.addEventListener('resize', applyView);
window.addEventListener('beforeunload', () => { if (S.dirty && S.wf) navigator.sendBeacon('/api/workflows/' + S.wf.id + '/beacon', new Blob([JSON.stringify(S.wf)], { type: 'application/json' })); });

// Live updates from the server: other tabs, schedules, HTTP triggers, hand-edited JSON files.
function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = async (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'workflow_saved' || e.type === 'workflow_deleted') {
      if (e.client === CLIENT) return;
      const before = new Set(S.list.map((w) => w.id));
      await loadList();
      // Saved by another process (e.g. the assistant): offer to open it.
      if (e.type === 'workflow_saved' && e.origin === 'disk' && (!S.wf || e.id !== S.wf.id)) {
        const w = S.list.find((x) => x.id === e.id);
        if (w) toast(`${before.has(e.id) ? 'Workflow updated' : 'New workflow'}: "${w.name}"`, { label: 'Open', run: () => openWorkflow(e.id) });
      }
      if (!S.wf || e.id !== S.wf.id) return;
      if (e.type === 'workflow_deleted') return S.list.length ? openWorkflow(S.list[0].id) : createWorkflow();
      if (S.dirty || S.saving || (e.rev && e.rev <= S.wf.rev)) return;
      const fresh = await api('GET', '/api/workflows/' + e.id);
      if (fresh.rev <= S.wf.rev) return;
      S.wf = fresh;
      if (S.sel && S.sel.kind === 'node' && !nodeById(S.sel.id)) S.sel = null;
      renderCanvas();
      if (!$('#inspector').contains(document.activeElement)) renderInspector();
      paintSaveState();
      toast('Workflow updated from outside this tab.');
    } else if (e.type === 'run_started' || e.type === 'run_finished') {
      refreshActive();
      // A run started elsewhere (schedule, HTTP) shows up live when nothing else is being watched.
      if (e.type === 'run_started' && !e.parentRunId && S.wf && e.workflowId === S.wf.id && !S.es && (!S.run || S.run.status !== 'running') && e.trigger !== 'manual') watchRun(e.runId);
    } else if (e.type === 'schedules_changed' && S.dlg === 'schedules') openSchedules();
    else if (e.type === 'assistant' && window.Assistant) window.Assistant.onGlobal(e);
  };
}

(async function init() {
  applyView();
  await Promise.all([refreshStatus(), loadProjects()]);
  await loadList();
  const last = ls.get('gcw.last');
  if (S.list.length) await openWorkflow(S.list.some((w) => w.id === last) ? last : S.list[0].id);
  else await createWorkflow();
  listen();
  refreshActive();
  document.dispatchEvent(new Event('studio-ready')); // assistant, tutorial
})().catch((e) => { document.body.prepend(h('div', { class: 'banner error' }, 'Could not load: ' + e.message)); });
