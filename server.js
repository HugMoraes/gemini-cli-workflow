'use strict';
// Local studio server. No dependencies: node:http + JSON files + Server-Sent Events.
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const gemini = require('./lib/gemini');
const engine = require('./lib/engine');
const scheduler = require('./lib/scheduler');
const assistant = require('./lib/assistant');
const environment = require('./lib/environment');
const { seed } = require('./lib/seed');
const { onStopSignal } = require('./lib/processes');

const PORT = Number(process.env.PORT) || 4317;
const HOST = '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const DOCS = path.join(__dirname, 'docs');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

store.ensureDirs();
seed();
onStopSignal();

// ---------- SSE ----------
const globalClients = new Set();
function sseOpen(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(': connected\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  res.on('close', () => clearInterval(ping));
}
function sseSend(res, data) {
  res.write('data: ' + JSON.stringify(data) + '\n\n');
}
function broadcast(data) {
  for (const res of globalClients) sseSend(res, data);
}
store.watchWorkflows(({ id, deleted }) => broadcast({ type: deleted ? 'workflow_deleted' : 'workflow_saved', id, origin: 'disk' }));

// ---------- helpers ----------
function send(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 8 * 1024 * 1024) { reject(Object.assign(new Error('Body too large'), { code: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(Object.assign(new Error('Invalid JSON body'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}
// This server can launch processes, so only this machine may talk to it: reject
// foreign Host headers (DNS rebinding) and cross-site browser requests (CSRF).
function allowed(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try { if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) return false; } catch { return false; }
  }
  return true;
}

// Every run in this process (manual, API, scheduled, nested) is announced to the browser.
const runEvent = (type) => (run) => broadcast({ type, runId: run.state.id, workflowId: run.state.workflowId, status: run.state.status, trigger: run.state.trigger, parentRunId: run.state.parentRunId });
engine.bus.on('run_started', runEvent('run_started'));
engine.bus.on('run_finished', runEvent('run_finished'));
scheduler.start(() => broadcast({ type: 'schedules_changed' }));

function liveSummary(r) {
  const live = engine.getActive(r.id);
  if (live) return store.runSummary(live.state);
  return r.status === 'running' ? { ...r, status: 'interrupted' } : r; // server stopped mid-run
}
function listDocs() {
  let files = [];
  try { files = fs.readdirSync(DOCS).filter((f) => /^[\w.-]+\.md$/.test(f)).sort(); } catch {}
  return files.map((file) => {
    const text = fs.readFileSync(path.join(DOCS, file), 'utf8');
    return { file, title: (text.match(/^#\s+(.+)$/m) || [, file])[1], text };
  });
}

// ---------- routes ----------
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  let r;

  if (p === '/api/status' && m === 'GET') return send(res, 200, { ...gemini.status(store.getSettings()), dataDir: store.DIRS.data, node: process.version });

  if (p === '/api/settings' && m === 'GET') return send(res, 200, store.getPublicSettings());
  if (p === '/api/settings' && m === 'PUT') return send(res, 200, store.saveSettings(await readBody(req)));

  if (p === '/api/events' && m === 'GET') {
    sseOpen(res);
    globalClients.add(res);
    res.on('close', () => globalClients.delete(res));
    return;
  }

  if (p === '/api/workflows' && m === 'GET') return send(res, 200, store.listWorkflows());
  if (p === '/api/workflows' && m === 'POST') {
    const body = await readBody(req);
    delete body.id;
    const wf = store.saveWorkflow(body);
    broadcast({ type: 'workflow_saved', id: wf.id, rev: wf.rev, client: body.client });
    return send(res, 201, wf);
  }

  if ((r = p.match(/^\/api\/workflows\/([^/]+)$/))) {
    const key = decodeURIComponent(r[1]);
    if (m === 'GET') {
      const wf = store.getWorkflow(key);
      return wf ? send(res, 200, wf) : send(res, 404, { error: 'Workflow not found' });
    }
    if (m === 'PUT') {
      if (!store.safeId(key)) return send(res, 400, { error: 'Bad id' });
      const body = await readBody(req);
      const client = body.client;
      delete body.client;
      const wf = store.saveWorkflow({ ...body, id: key });
      broadcast({ type: 'workflow_saved', id: wf.id, rev: wf.rev, client });
      return send(res, 200, { id: wf.id, rev: wf.rev, updatedAt: wf.updatedAt });
    }
    if (m === 'DELETE') {
      const ok = store.deleteWorkflow(key);
      if (ok) scheduler.removeForWorkflow(key);
      if (ok) broadcast({ type: 'workflow_deleted', id: key });
      return send(res, ok ? 200 : 404, { ok });
    }
  }

  // Last-moment save sent by the browser (navigator.sendBeacon) when a tab closes.
  if ((r = p.match(/^\/api\/workflows\/([^/]+)\/beacon$/)) && m === 'POST') {
    if (!store.safeId(r[1])) return send(res, 400, { error: 'Bad id' });
    const wf = store.saveWorkflow({ ...(await readBody(req)), id: r[1] });
    broadcast({ type: 'workflow_saved', id: wf.id, rev: wf.rev });
    return send(res, 200, { ok: true });
  }

  if ((r = p.match(/^\/api\/workflows\/([^/]+)\/run$/)) && m === 'POST') {
    const wf = store.getWorkflow(decodeURIComponent(r[1]));
    if (!wf) return send(res, 404, { error: 'Workflow not found' });
    const body = await readBody(req);
    const run = engine.startRun(wf, { input: body.input, vars: body.vars, engine: body.engine, trigger: body.trigger === 'manual' ? 'manual' : 'api' });
    if (url.searchParams.get('wait') === '1' || body.wait) {
      res.on('close', () => { if (!res.writableEnded) run.cancel(); });
      const s = await run.done;
      return send(res, s.status === 'done' ? 200 : 500, { runId: s.id, status: s.status, result: s.result, outputs: s.outputs, error: s.error });
    }
    return send(res, 202, { runId: run.state.id, status: 'running', engine: run.state.engine });
  }

  // What would this block execute? (files, flags, env) — nothing is written.
  if ((r = p.match(/^\/api\/workflows\/([^/]+)\/nodes\/([^/]+)\/preview$/)) && m === 'GET') {
    const wf = store.getWorkflow(decodeURIComponent(r[1]));
    const node = wf && wf.nodes.find((n) => n.id === r[2]);
    if (!node || node.type !== 'agent') return send(res, 404, { error: 'Agent block not found' });
    try {
      const sessionId = node.config.session === 'resume' ? gemini.getSession(wf.id, node.id) : null;
      const plan = gemini.buildInvocation(wf, node, node.config.prompt || '{{input}}', store.getSettings(), { sessionId });
      return send(res, 200, { command: plan.display, cwd: plan.cwd, env: plan.envDisplay, stdin: plan.stdin, files: plan.files, notes: plan.notes, sessionId });
    } catch (e) {
      return send(res, 200, { error: e.message });
    }
  }
  if ((r = p.match(/^\/api\/workflows\/([^/]+)\/nodes\/([^/]+)\/session$/)) && m === 'DELETE') {
    if (!store.safeId(r[1]) || !store.safeId(r[2])) return send(res, 400, { error: 'Bad id' });
    gemini.clearSession(r[1], r[2]);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/docs' && m === 'GET') return send(res, 200, listDocs());

  // What the user's Gemini environment provides, for a project folder (default: Gemini's default folder).
  if (p === '/api/environment' && m === 'GET') {
    const dir = url.searchParams.get('dir') || environment.defaultProjectDir();
    return send(res, 200, environment.publicDetect(dir));
  }
  if (p === '/api/projects' && m === 'GET') {
    const check = url.searchParams.get('check');
    let exists;
    if (check) { try { exists = fs.statSync(check).isDirectory(); } catch { exists = false; } }
    return send(res, 200, { default: environment.defaultProjectDir(), known: environment.knownProjects(), exists });
  }

  // ---- built-in assistant ----
  if (p === '/api/assistant/conversations' && m === 'GET') return send(res, 200, assistant.list());
  if (p === '/api/assistant/conversations' && m === 'POST') return send(res, 201, assistant.create());
  if ((r = p.match(/^\/api\/assistant\/conversations\/([^/]+)$/))) {
    if (m === 'GET') { const c = assistant.snapshot(r[1]); return c ? send(res, 200, c) : send(res, 404, { error: 'Conversation not found' }); }
    if (m === 'PATCH') { const c = assistant.rename(r[1], (await readBody(req)).title); return c ? send(res, 200, c) : send(res, 404, { error: 'Conversation not found' }); }
    if (m === 'DELETE') return send(res, assistant.remove(r[1]) ? 200 : 404, { ok: true });
  }
  if ((r = p.match(/^\/api\/assistant\/conversations\/([^/]+)\/messages$/)) && m === 'POST') {
    const body = await readBody(req);
    try { return send(res, 202, assistant.send(r[1], body.text, body.context)); }
    catch (e) { return send(res, e.code || 500, { error: e.message }); }
  }
  if ((r = p.match(/^\/api\/assistant\/conversations\/([^/]+)\/cancel$/)) && m === 'POST') return send(res, 200, { ok: assistant.cancel(r[1]) });
  if ((r = p.match(/^\/api\/assistant\/conversations\/([^/]+)\/events$/)) && m === 'GET') {
    const snap = assistant.snapshot(r[1]);
    if (!snap) return send(res, 404, { error: 'Conversation not found' });
    sseOpen(res);
    sseSend(res, { type: 'snapshot', conversation: snap });
    const em = assistant.emitter(r[1]);
    const on = (e) => sseSend(res, e);
    em.on('event', on);
    res.on('close', () => em.off('event', on));
    return;
  }

  if (p === '/api/schedules' && m === 'GET') return send(res, 200, scheduler.list());
  if (p === '/api/schedules' && m === 'POST') {
    try { const s = scheduler.create(await readBody(req)); broadcast({ type: 'schedules_changed' }); return send(res, 201, s); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }
  if ((r = p.match(/^\/api\/schedules\/([^/]+)$/))) {
    if (m === 'PUT') {
      try {
        const s = scheduler.update(r[1], await readBody(req));
        if (s) broadcast({ type: 'schedules_changed' });
        return s ? send(res, 200, s) : send(res, 404, { error: 'Schedule not found' });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (m === 'DELETE') { const ok = scheduler.remove(r[1]); broadcast({ type: 'schedules_changed' }); return send(res, ok ? 200 : 404, { ok }); }
  }
  if ((r = p.match(/^\/api\/schedules\/([^/]+)\/run$/)) && m === 'POST') {
    try { const run = scheduler.fire(r[1], true); return send(res, 202, { runId: run.state.id }); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (p === '/api/runs' && m === 'GET') {
    const q = url.searchParams;
    return send(res, 200, store.listRuns({ workflowId: q.get('workflowId') || null, children: q.get('children') === '1', limit: Math.min(300, Number(q.get('limit')) || 60) }).map(liveSummary));
  }
  if (p === '/api/runs/active' && m === 'GET') return send(res, 200, engine.listActive().map((x) => store.runSummary(x.state)));
  if (p === '/api/runs/cancel-all' && m === 'POST') {
    const body = await readBody(req);
    const targets = engine.listActive().filter((x) => !body.workflowId || x.state.workflowId === body.workflowId);
    for (const x of targets) x.cancel();
    return send(res, 200, { cancelled: targets.length });
  }
  if ((r = p.match(/^\/api\/runs\/([^/]+)$/)) && m === 'GET') {
    const live = engine.getActive(r[1]);
    const run = live ? live.state : store.getRun(r[1]);
    return run ? send(res, 200, run) : send(res, 404, { error: 'Run not found' });
  }
  if ((r = p.match(/^\/api\/runs\/([^/]+)\/cancel$/)) && m === 'POST') {
    const live = engine.getActive(r[1]);
    if (live) live.cancel();
    return send(res, 200, { ok: !!live });
  }
  if ((r = p.match(/^\/api\/runs\/([^/]+)\/events$/)) && m === 'GET') {
    const live = engine.getActive(r[1]);
    const snapshot = live ? live.state : store.getRun(r[1]);
    if (!snapshot) return send(res, 404, { error: 'Run not found' });
    sseOpen(res);
    sseSend(res, { type: 'snapshot', run: snapshot });
    if (!live || live.state.status !== 'running') return res.end();
    const on = (e) => { sseSend(res, e); if (e.type === 'run_end') res.end(); };
    live.on('event', on);
    res.on('close', () => live.off('event', on));
    return;
  }

  send(res, 404, { error: 'Not found' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (!allowed(req)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Forbidden'); }
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
  api(req, res, url).catch((e) => {
    if (res.headersSent) return res.end();
    send(res, e.code && e.code >= 400 && e.code < 500 ? e.code : 500, { error: e.message });
  });
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set another one: PORT=4400 node server.js` : e.message);
  process.exit(1);
});
assistant.setBaseUrl(`http://localhost:${PORT}`);
assistant.recover();
assistant.setGlobalListener((e) => broadcast(e));
server.listen(PORT, HOST, () => {
  const st = gemini.status(store.getSettings());
  console.log(`Gemini CLI Workflow Studio  →  http://localhost:${PORT}`);
  console.log(`  Gemini CLI: ${st.found ? `${st.path}${st.version ? ' (v' + st.version + ')' : ''}` : 'not found'}`);
  console.log(`  Auth:       ${st.auth.length ? st.auth.join(', ') : 'none detected'}`);
  if (st.authWarning) console.log(`  Warning:    ${st.authWarning}`);
  console.log(`  Engine:     ${st.engine}${st.engine === 'mock' ? '  (simulated responses; no model is called)' : ''}`);
});
