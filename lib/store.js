'use strict';
// Persistence: workflows, runs and settings are plain JSON files under ./data.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.GCW_DATA_DIR ? path.resolve(process.env.GCW_DATA_DIR) : path.join(ROOT, 'data');
const DIRS = {
  data: DATA,
  workflows: path.join(DATA, 'workflows'),
  runs: path.join(DATA, 'runs'),
  workspaces: path.join(DATA, 'workspaces'),
  outputs: path.join(DATA, 'outputs'),
};
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const MASK = '********';

function ensureDirs() {
  for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
}

function uid(prefix) {
  return prefix + '_' + crypto.randomBytes(5).toString('hex');
}

function safeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Atomic write (tmp + rename). Falls back to a direct write when a sync client
// (OneDrive, antivirus) briefly locks the target.
function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    fs.writeFileSync(file, text);
  }
}
function writeJson(file, obj) {
  writeText(file, JSON.stringify(obj, null, 2));
}

// ---------- settings ----------
const DEFAULT_SETTINGS = { engine: 'auto', geminiPath: '', defaultModel: '', maxConcurrency: 4, assistantModel: '', assistantApproval: 'auto_edit', env: {} };

function getSettings() {
  const s = { ...DEFAULT_SETTINGS, ...(readJson(SETTINGS_FILE, {}) || {}) };
  if (!s.env || typeof s.env !== 'object') s.env = {};
  s.maxConcurrency = Math.max(1, Math.min(32, Number(s.maxConcurrency) || 4));
  return s;
}
// What the browser gets: env values are never sent back.
function getPublicSettings() {
  const s = getSettings();
  const env = {};
  for (const k of Object.keys(s.env)) env[k] = MASK;
  return { ...s, env };
}
function saveSettings(patch) {
  const cur = getSettings();
  const next = { ...cur };
  for (const k of ['engine', 'geminiPath', 'defaultModel', 'maxConcurrency', 'assistantModel', 'assistantApproval']) {
    if (patch[k] !== undefined) next[k] = patch[k];
  }
  if (patch.env && typeof patch.env === 'object') {
    const env = {};
    for (const [k, v] of Object.entries(patch.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      env[k] = v === MASK ? (cur.env[k] ?? '') : String(v);
    }
    next.env = env;
  }
  writeJson(SETTINGS_FILE, next);
  return getPublicSettings();
}

// ---------- workflows ----------
const cache = new Map(); // id -> serialized JSON last written/read by this process

function wfFile(id) {
  return path.join(DIRS.workflows, id + '.json');
}

function normalizeWorkflow(w) {
  const wf = w && typeof w === 'object' ? w : {};
  wf.id = safeId(wf.id) ? wf.id : uid('wf');
  wf.name = String(wf.name || 'Untitled workflow').slice(0, 120);
  wf.description = String(wf.description || '');
  wf.defaults = { cwd: '', ...(wf.defaults || {}) };
  const lib = wf.library || {};
  wf.library = {
    subagents: Array.isArray(lib.subagents) ? lib.subagents : [],
    skills: Array.isArray(lib.skills) ? lib.skills : [],
    mcpServers: Array.isArray(lib.mcpServers) ? lib.mcpServers : [],
  };
  wf.nodes = (Array.isArray(wf.nodes) ? wf.nodes : []).filter((n) => n && safeId(n.id) && n.type);
  for (const n of wf.nodes) {
    n.name = String(n.name || n.type);
    n.x = Number(n.x) || 0;
    n.y = Number(n.y) || 0;
    n.config = n.config && typeof n.config === 'object' ? n.config : {};
  }
  const ids = new Set(wf.nodes.map((n) => n.id));
  wf.edges = (Array.isArray(wf.edges) ? wf.edges : []).filter(
    (e) => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to
  );
  for (const e of wf.edges) {
    e.id = safeId(e.id) ? e.id : uid('e');
    e.fromPort = e.fromPort || 'out';
  }
  wf.rev = Number(wf.rev) || 0;
  return wf;
}

function listWorkflows() {
  let files = [];
  try { files = fs.readdirSync(DIRS.workflows); } catch {}
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const wf = readJson(path.join(DIRS.workflows, f), null);
    if (!wf || !wf.id) continue;
    out.push({ id: wf.id, name: wf.name, description: wf.description || '', updatedAt: wf.updatedAt, nodes: (wf.nodes || []).length });
  }
  out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return out;
}

function getWorkflow(idOrName) {
  if (safeId(idOrName) && fs.existsSync(wfFile(idOrName))) {
    const wf = readJson(wfFile(idOrName), null);
    if (wf) return normalizeWorkflow(wf);
  }
  const needle = String(idOrName || '').trim().toLowerCase();
  const hit = listWorkflows().find((w) => String(w.name).trim().toLowerCase() === needle);
  return hit ? normalizeWorkflow(readJson(wfFile(hit.id), null)) : null;
}

function saveWorkflow(input) {
  const wf = normalizeWorkflow(input);
  const prev = readJson(wfFile(wf.id), null);
  wf.rev = ((prev && Number(prev.rev)) || 0) + 1;
  wf.createdAt = (prev && prev.createdAt) || wf.createdAt || new Date().toISOString();
  wf.updatedAt = new Date().toISOString();
  const text = JSON.stringify(wf, null, 2);
  cache.set(wf.id, text);
  writeText(wfFile(wf.id), text);
  return wf;
}

function deleteWorkflow(id) {
  if (!safeId(id)) return false;
  cache.delete(id);
  try { fs.unlinkSync(wfFile(id)); } catch { return false; }
  fs.rmSync(path.join(DIRS.workspaces, id), { recursive: true, force: true });
  return true;
}

// Watch the workflows folder so edits made outside the app (or by another
// process) are pushed to open browser tabs.
function watchWorkflows(onChange) {
  const timers = new Map();
  try {
    fs.watch(DIRS.workflows, (_evt, filename) => {
      if (!filename || !filename.endsWith('.json')) return;
      const id = filename.slice(0, -5);
      if (!safeId(id)) return;
      clearTimeout(timers.get(id));
      timers.set(id, setTimeout(() => {
        timers.delete(id);
        let text = null;
        try { text = fs.readFileSync(wfFile(id), 'utf8'); } catch {}
        if (text === null) {
          if (cache.has(id)) { cache.delete(id); onChange({ id, deleted: true }); }
          return;
        }
        if (cache.get(id) === text) return; // our own write
        try { JSON.parse(text); } catch { return; } // half-written file
        cache.set(id, text);
        onChange({ id, deleted: false });
      }, 150));
    });
  } catch {}
}

// ---------- runs ----------
function runFile(id) {
  return path.join(DIRS.runs, id + '.json');
}
function saveRun(run) {
  writeJson(runFile(run.id), run);
}
function getRun(id) {
  return safeId(id) ? readJson(runFile(id), null) : null;
}
function runSummary(r) {
  return {
    id: r.id, workflowId: r.workflowId, workflowName: r.workflowName, status: r.status, engine: r.engine,
    trigger: r.trigger || 'manual', label: r.label || '', parentRunId: r.parentRunId || null, scheduleId: r.scheduleId || null,
    startedAt: r.startedAt, endedAt: r.endedAt, input: String(r.input || '').slice(0, 140), error: r.error ? String(r.error).slice(0, 200) : null,
  };
}
const RUNS_KEPT = 500;
function listRuns({ workflowId = null, children = false, limit = 60 } = {}) {
  let files = [];
  try { files = fs.readdirSync(DIRS.runs).filter((f) => f.endsWith('.json')); } catch {}
  files.sort().reverse(); // run ids start with a timestamp
  // Keep the folder from growing without bound.
  for (const f of files.slice(RUNS_KEPT)) { try { fs.unlinkSync(path.join(DIRS.runs, f)); } catch {} }
  const out = [];
  for (const f of files.slice(0, RUNS_KEPT)) {
    if (out.length >= limit) break;
    const r = readJson(path.join(DIRS.runs, f), null);
    if (!r || (!children && r.parentRunId)) continue;
    // With nested runs shown, a workflow's list also holds the runs its own runs started.
    if (workflowId && r.workflowId !== workflowId && !(children && r.rootWorkflowId === workflowId)) continue;
    out.push(runSummary(r));
  }
  return out;
}

// ---------- schedules ----------
const SCHEDULES_FILE = path.join(DATA, 'schedules.json');
function getSchedules() {
  const list = readJson(SCHEDULES_FILE, []);
  return Array.isArray(list) ? list : [];
}
function saveSchedules(list) {
  writeJson(SCHEDULES_FILE, list);
}

module.exports = {
  ROOT, DIRS, MASK, ensureDirs, uid, safeId, readJson, writeJson, writeText,
  getSettings, getPublicSettings, saveSettings,
  normalizeWorkflow, listWorkflows, getWorkflow, saveWorkflow, deleteWorkflow, watchWorkflows,
  saveRun, getRun, listRuns, runSummary,
  getSchedules, saveSchedules,
};
