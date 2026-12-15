'use strict';
// Runs workflows on a timetable. Lives inside the server process: schedules fire
// only while `node server.js` is running. Times are this computer's local time.
const store = require('./store');
const engine = require('./engine');
const gemini = require('./gemini');

const DAY = 24 * 60 * 60 * 1000;
const UNIT_MS = { minutes: 60 * 1000, hours: 60 * 60 * 1000, days: DAY };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---------- cron (minute hour day-of-month month day-of-week) ----------
function cronField(text, min, max) {
  const set = new Set();
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) throw new Error(`Cannot read "${part}" in the cron expression.`);
    let lo = min, hi = max;
    if (m[1] !== '*') {
      const [a, b] = m[1].split('-').map(Number);
      lo = a;
      hi = b === undefined ? (m[2] ? max : a) : b;
    }
    const step = m[2] ? Number(m[2]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`"${part}" is out of range (${min}-${max}) in the cron expression.`);
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return set;
}
function parseCron(expr) {
  const f = String(expr || '').trim().split(/\s+/);
  if (f.length !== 5) throw new Error('A cron expression needs 5 fields: minute hour day-of-month month day-of-week.');
  const dow = new Set([...cronField(f[4], 0, 7)].map((v) => v % 7)); // 7 is also Sunday
  return { min: cronField(f[0], 0, 59), hour: cronField(f[1], 0, 23), dom: cronField(f[2], 1, 31), mon: cronField(f[3], 1, 12), dow, domAny: f[2] === '*', dowAny: f[4] === '*' };
}
function cronNext(expr, from) {
  const c = parseCron(expr);
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const dayOk = c.domAny || c.dowAny ? c.dom.has(d.getDate()) && c.dow.has(d.getDay()) : c.dom.has(d.getDate()) || c.dow.has(d.getDay());
    if (!c.mon.has(d.getMonth() + 1) || !dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!c.hour.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (c.min.has(d.getMinutes())) return d.getTime();
    d.setMinutes(d.getMinutes() + 1);
  }
  throw new Error('That cron expression never matches a date.');
}

function atTime(day, hhmm) {
  const [h, m] = String(hhmm || '09:00').split(':').map(Number);
  const d = new Date(day);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

/** The next moment (ms) a schedule should fire strictly after `from`. Throws on an invalid rule. */
function nextRun(s, from = Date.now()) {
  switch (s.kind) {
    case 'interval': {
      const every = Number(s.every);
      if (!(every > 0) || !UNIT_MS[s.unit]) throw new Error('Set how often it repeats (a number above 0).');
      return from + Math.max(60 * 1000, every * UNIT_MS[s.unit]);
    }
    case 'daily':
    case 'weekly': {
      if (!/^\d{1,2}:\d{2}$/.test(String(s.time || ''))) throw new Error('Set a time of day as HH:MM.');
      const days = s.kind === 'weekly' ? (Array.isArray(s.days) ? s.days.map(Number) : []) : [0, 1, 2, 3, 4, 5, 6];
      if (!days.length) throw new Error('Pick at least one day of the week.');
      for (let i = 0; i <= 7; i++) {
        const d = atTime(from + i * DAY, s.time);
        if (d.getTime() > from && days.includes(d.getDay())) return d.getTime();
      }
      throw new Error('Could not compute the next day.');
    }
    case 'cron':
      return cronNext(s.cron, from);
    default:
      throw new Error('Unknown schedule type.');
  }
}

function describe(s) {
  try {
    if (s.kind === 'interval') return `Every ${Number(s.every) === 1 ? s.unit.slice(0, -1) : s.every + ' ' + s.unit}`;
    if (s.kind === 'daily') return `Every day at ${s.time}`;
    if (s.kind === 'weekly') return `Every ${[...(s.days || [])].sort().map((d) => DAY_NAMES[d]).join(', ')} at ${s.time}`;
    if (s.kind === 'cron') return `Cron: ${s.cron}`;
  } catch {}
  return '';
}

function clean(input, prev) {
  const s = { ...(prev || {}) };
  for (const k of ['name', 'workflowId', 'kind', 'unit', 'time', 'cron', 'input', 'vars', 'engine', 'overlap']) if (input[k] !== undefined) s[k] = String(input[k]);
  if (input.every !== undefined) s.every = Number(input.every);
  if (input.days !== undefined) s.days = (Array.isArray(input.days) ? input.days : []).map(Number).filter((d) => d >= 0 && d <= 6);
  if (input.enabled !== undefined) s.enabled = !!input.enabled;
  s.kind = s.kind || 'interval';
  s.overlap = s.overlap === 'allow' ? 'allow' : 'skip';
  if (!store.getWorkflow(s.workflowId)) throw new Error('Choose a workflow for this schedule.');
  nextRun(s); // validates the rule
  return s;
}

function publicView(s) {
  const wf = store.getWorkflow(s.workflowId);
  return { ...s, description: describe(s), workflowName: wf ? wf.name : '(deleted workflow)' };
}
function list() {
  return store.getSchedules().map(publicView);
}
function create(input) {
  const s = clean(input, { id: store.uid('sch'), enabled: true, createdAt: new Date().toISOString(), lastRunAt: null, lastRunId: null, lastStatus: null, lastError: null });
  s.name = s.name || 'Schedule';
  s.nextRunAt = s.enabled ? nextRun(s) : null;
  store.saveSchedules([...store.getSchedules(), s]);
  return publicView(s);
}
function update(id, input) {
  const all = store.getSchedules();
  const i = all.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const s = clean(input, all[i]);
  s.nextRunAt = s.enabled ? nextRun(s) : null;
  all[i] = s;
  store.saveSchedules(all);
  return publicView(s);
}
function remove(id) {
  const all = store.getSchedules();
  const next = all.filter((x) => x.id !== id);
  store.saveSchedules(next);
  return next.length !== all.length;
}
function removeForWorkflow(workflowId) {
  const all = store.getSchedules();
  const next = all.filter((x) => x.workflowId !== workflowId);
  if (next.length !== all.length) store.saveSchedules(next);
}
function patch(id, fields) {
  const all = store.getSchedules();
  const s = all.find((x) => x.id === id);
  if (!s) return;
  Object.assign(s, fields);
  store.saveSchedules(all);
}

const running = new Map(); // scheduleId -> run id currently active
let onChange = () => {};

/** Starts the schedule's workflow now. `manual` = "Run now" button (ignores overlap rule). */
function fire(id, manual = false) {
  const s = store.getSchedules().find((x) => x.id === id);
  if (!s) throw new Error('Schedule not found.');
  const wf = store.getWorkflow(s.workflowId);
  if (!wf) {
    patch(id, { lastRunAt: new Date().toISOString(), lastStatus: 'error', lastError: 'The workflow was deleted.' });
    throw new Error('The workflow was deleted.');
  }
  const still = running.get(id);
  if (!manual && s.overlap !== 'allow' && still && engine.getActive(still) && engine.getActive(still).state.status === 'running') {
    patch(id, { lastSkippedAt: new Date().toISOString() });
    return null;
  }
  const run = engine.startRun(wf, { input: s.input || '', vars: gemini.envLines(s.vars), engine: s.engine || undefined, trigger: 'schedule', scheduleId: id, label: s.name });
  running.set(id, run.state.id);
  patch(id, { lastRunAt: run.state.startedAt, lastRunId: run.state.id, lastStatus: 'running', lastError: null });
  run.done.then((st) => {
    if (running.get(id) === st.id) running.delete(id);
    patch(id, { lastStatus: st.status, lastError: st.status === 'error' ? String(st.error || '').slice(0, 500) : null });
    onChange();
  });
  onChange();
  return run;
}

function tick() {
  const now = Date.now();
  let dirty = false;
  const all = store.getSchedules();
  for (const s of all) {
    if (!s.enabled) continue;
    if (!s.nextRunAt) { try { s.nextRunAt = nextRun(s, now); dirty = true; } catch {} continue; }
    if (s.nextRunAt > now) continue;
    try {
      const steady = nextRun(s, s.nextRunAt); // keep intervals on their grid instead of drifting
      s.nextRunAt = steady > now ? steady : nextRun(s, now);
    } catch { s.enabled = false; s.nextRunAt = null; }
    dirty = true;
    store.saveSchedules(all); // persist the new time before starting, so a crash cannot double-fire
    try { fire(s.id); } catch {}
    Object.assign(s, store.getSchedules().find((x) => x.id === s.id) || {});
  }
  if (dirty) { store.saveSchedules(all); onChange(); }
}

function start(changeListener) {
  onChange = changeListener || onChange;
  // Runs missed while the server was off are not replayed: each schedule simply
  // continues from its next upcoming time.
  const now = Date.now();
  const all = store.getSchedules();
  for (const s of all) {
    if (s.lastStatus === 'running') s.lastStatus = 'interrupted';
    if (s.enabled && (!s.nextRunAt || s.nextRunAt <= now)) { try { s.nextRunAt = nextRun(s, now); } catch { s.nextRunAt = null; } }
  }
  if (all.length) store.saveSchedules(all);
  const timer = setInterval(tick, 10 * 1000);
  timer.unref();
  return timer;
}

module.exports = { start, list, create, update, remove, removeForWorkflow, fire, nextRun, describe, parseCron };
