'use strict';
// The built-in assistant: conversations with Gemini CLI that know the studio.
// Each conversation is one Gemini CLI session (continued with --resume). The CLI runs
// in a small workspace that adds the assistant's own skills and instructions on top of
// the user's normal Gemini environment (~/.gemini settings, GEMINI.md, MCP servers,
// skills and extensions all still apply).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const store = require('./store');
const gemini = require('./gemini');

const SRC = path.join(store.ROOT, 'assistant');
const DIR = () => path.join(store.DIRS.data, 'assistant');
const CONV = () => path.join(DIR(), 'conversations');
const WS = () => path.join(DIR(), 'ws');
const TURN_TIMEOUT_MS = 60 * 60 * 1000;

const live = new Map(); // conversation id -> { emitter, abort, message }
const emitters = new Map();
let baseUrl = 'http://localhost:4317';
let onGlobal = () => {};

function setBaseUrl(url) { baseUrl = url; }
/** Called with { type: 'assistant', id, busy, title } whenever a conversation starts or stops answering. */
function setGlobalListener(fn) { onGlobal = fn; }
function emitter(id) {
  if (!emitters.has(id)) { const e = new EventEmitter(); e.setMaxListeners(50); emitters.set(id, e); }
  return emitters.get(id);
}
function emit(id, ev) {
  emitter(id).emit('event', ev);
  if (ev.type === 'busy') onGlobal({ type: 'assistant', id, busy: ev.busy, title: ev.title });
}

// ---------- storage ----------
const file = (id) => path.join(CONV(), id + '.json');
function load(id) { return store.safeId(id) ? store.readJson(file(id), null) : null; }
function save(conv) { conv.updatedAt = new Date().toISOString(); store.writeJson(file(conv.id), conv); }
function publicConv(c) {
  return { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, busy: live.has(c.id), messages: c.messages, hasSession: !!c.sessionId };
}
function list() {
  let names = [];
  try { names = fs.readdirSync(CONV()).filter((f) => f.endsWith('.json')); } catch {}
  return names.map((f) => store.readJson(path.join(CONV(), f), null)).filter(Boolean)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((c) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, busy: live.has(c.id), count: c.messages.length }));
}
function create() {
  fs.mkdirSync(CONV(), { recursive: true });
  const conv = { id: store.uid('chat'), title: 'New conversation', createdAt: new Date().toISOString(), sessionId: null, messages: [] };
  save(conv);
  return publicConv(conv);
}
function get(id) { const c = load(id); return c ? publicConv(c) : null; }
function rename(id, title) {
  const c = load(id);
  if (!c) return null;
  c.title = String(title || '').trim().slice(0, 80) || c.title;
  save(c);
  return publicConv(c);
}

/** Deletes a conversation for good, including its Gemini CLI session. */
function remove(id) {
  const c = load(id);
  if (!c) return false;
  const t = live.get(id);
  if (t) t.abort.abort();
  try { fs.unlinkSync(file(id)); } catch {}
  emitters.delete(id);
  if (c.sessionId) {
    const loc = gemini.locateGemini(store.getSettings());
    if (loc && loc.kind === 'node') {
      try {
        const p = spawn(process.execPath, [loc.script, '--delete-session', c.sessionId], { cwd: WS(), env: { ...process.env, ...(store.getSettings().env || {}), GEMINI_CLI_TRUST_WORKSPACE: 'true' }, stdio: 'ignore', windowsHide: true });
        p.on('error', () => {});
      } catch {}
    }
  }
  return true;
}

// ---------- workspace ----------
function walk(dir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of names) { const p = path.join(dir, e.name); e.isDirectory() ? out.push(...walk(p)) : out.push(p); }
  return out;
}
/** Writes the assistant's instructions and skills into its workspace (only what changed). */
function prepareWorkspace() {
  const vars = { ROOT: store.ROOT, DOCS: path.join(store.ROOT, 'docs'), STUDIO: path.join(store.ROOT, 'tools', 'studio.js'), URL: baseUrl };
  const fill = (text) => text.replace(/\{\{(ROOT|DOCS|STUDIO|URL)\}\}/g, (_, k) => vars[k]);
  const ws = WS();
  const files = [];
  for (const src of walk(SRC)) {
    const rel = path.relative(SRC, src);
    const dest = rel.startsWith('skills' + path.sep) ? path.join(ws, '.gemini', rel) : path.join(ws, rel);
    files.push({ path: dest, content: /\.(md|txt|json)$/i.test(src) ? fill(fs.readFileSync(src, 'utf8')) : undefined, copyFrom: /\.(md|txt|json)$/i.test(src) ? undefined : src });
  }
  gemini.materialize({ cwd: ws, files, wipe: [path.join(ws, '.gemini', 'skills')] });
  return ws;
}

// ---------- turns ----------
function contextBlock(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  const lines = [];
  if (ctx.workflowId) lines.push(`Open workflow: "${ctx.workflowName || ''}" (id: ${ctx.workflowId})`);
  if (ctx.blockId) lines.push(`Selected block: "${ctx.blockName || ''}" (id: ${ctx.blockId}, type: ${ctx.blockType || '?'})`);
  if (ctx.runId) lines.push(`Run being viewed: ${ctx.runId} (status: ${ctx.runStatus || '?'})`);
  lines.push(`Studio URL: ${baseUrl}`);
  return '<studio_context>\n' + lines.join('\n') + '\n</studio_context>\n\n';
}

function assistantArgs(settings, sessionId) {
  const args = ['--output-format', 'stream-json', '--include-directories', path.join(store.ROOT, 'docs')];
  const approval = settings.assistantApproval || 'auto_edit';
  if (approval !== 'default') args.push('--approval-mode', approval);
  const model = String(settings.assistantModel || settings.defaultModel || '').trim();
  if (model) args.push('--model', model);
  // Outside yolo, still let it read, use its skills and call the studio data tool.
  if (approval !== 'yolo') {
    const policy = path.join(DIR(), 'policy.toml');
    store.writeText(policy, gemini.policyFile(['activate_skill', 'read_file', 'read_many_files', 'list_directory', 'glob', 'grep_search', 'write_file'], []) +
      '[[rule]]\ntoolName = "run_shell_command"\nargsPattern = "studio\\\\.js"\ndecision = "allow"\npriority = 150\n');
    args.push('--policy', policy);
  }
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

/** Starts a turn: the user's message, then the assistant's streamed reply. */
function send(id, text, ctx) {
  const conv = load(id);
  if (!conv) throw Object.assign(new Error('Conversation not found'), { code: 404 });
  if (live.has(id)) throw Object.assign(new Error('The assistant is still answering in this conversation.'), { code: 409 });
  const msgText = String(text || '').trim();
  if (!msgText) throw Object.assign(new Error('Empty message'), { code: 400 });

  const user = { id: store.uid('m'), role: 'user', text: msgText, at: new Date().toISOString() };
  const reply = { id: store.uid('m'), role: 'assistant', text: '', tools: [], pending: true, at: new Date().toISOString() };
  conv.messages.push(user, reply);
  if (conv.title === 'New conversation') conv.title = msgText.replace(/\s+/g, ' ').slice(0, 48) + (msgText.length > 48 ? '…' : '');
  save(conv);
  const abort = new AbortController();
  live.set(id, { abort, message: reply });
  emit(id, { type: 'message', message: user });
  emit(id, { type: 'message', message: reply });
  emit(id, { type: 'busy', busy: true, title: conv.title });

  (async () => {
    const settings = store.getSettings();
    const status = gemini.status(settings);
    const stdin = contextBlock(ctx) + msgText;
    const onEvent = (e) => {
      if (e.kind === 'chunk') { reply.text += e.text; emit(id, { type: 'chunk', messageId: reply.id, text: e.text }); }
      else if (e.kind === 'tool_use') {
        const t = { id: e.id, name: e.name, args: summarizeArgs(e.parameters), status: 'running' };
        reply.tools.push(t);
        emit(id, { type: 'tool', messageId: reply.id, tool: t });
      } else if (e.kind === 'tool_result') {
        const t = reply.tools.find((x) => x.id === e.id);
        if (t) { t.status = e.status; emit(id, { type: 'tool', messageId: reply.id, tool: t }); }
      }
    };
    try {
      if (status.engine === 'mock') {
        await mockReply(msgText, status, onEvent, abort.signal);
      } else {
        const loc = gemini.locateGemini(settings);
        if (!loc) throw new Error('Gemini CLI was not found. Install it or set its path in Settings.');
        const ws = prepareWorkspace();
        const plan = (sessionId) => ({
          cwd: ws,
          args: assistantArgs(settings, sessionId),
          env: { ...(settings.env || {}), GEMINI_CLI_TRUST_WORKSPACE: 'true', GCW_DATA_DIR: store.DIRS.data },
          stdin,
        });
        let res;
        try {
          res = await gemini.runGemini(loc, plan(conv.sessionId), { onEvent, signal: abort.signal, timeoutMs: TURN_TIMEOUT_MS });
        } catch (e) {
          // A session that no longer exists (deleted or expired): start a fresh one.
          if (!conv.sessionId || e.cancelled || reply.text) throw e;
          reply.tools = [];
          res = await gemini.runGemini(loc, plan(null), { onEvent, signal: abort.signal, timeoutMs: TURN_TIMEOUT_MS });
          reply.note = 'The previous Gemini session could not be resumed, so this answer started a new one.';
        }
        if (res.sessionId) conv.sessionId = res.sessionId;
      }
    } catch (e) {
      reply.error = e.cancelled ? 'Stopped.' : e.message;
    }
    reply.pending = false;
    // Save over the latest copy on disk (a rename may have happened meanwhile).
    const fresh = load(id);
    if (fresh) {
      const i = fresh.messages.findIndex((m) => m.id === reply.id);
      if (i >= 0) fresh.messages[i] = reply; else fresh.messages.push(reply);
      fresh.sessionId = conv.sessionId;
      save(fresh);
    }
    live.delete(id);
    emit(id, { type: 'done', message: reply });
    emit(id, { type: 'busy', busy: false });
  })();
  return { user, reply };
}

function summarizeArgs(p) {
  if (!p || typeof p !== 'object') return '';
  const v = p.command || p.file_path || p.absolute_path || p.path || p.pattern || p.name || p.query || p.url || JSON.stringify(p);
  return String(v).replace(/\s+/g, ' ').slice(0, 200);
}

function cancel(id) {
  const t = live.get(id);
  if (t) t.abort.abort();
  return !!t;
}

function mockReply(text, status, onEvent, signal) {
  const why = !status.found ? 'Gemini CLI was not found on this computer.' : !status.auth.length ? status.authWarning || 'Gemini CLI is not authenticated.' : 'The engine is set to Mock in Settings.';
  const reply = `**[MOCK — no model was called]** ${why}\n\nThe assistant answers with Gemini CLI, so it needs a working Gemini CLI. Open the engine button at the top right (Settings) to add \`GEMINI_API_KEY\` or another sign-in method, then ask again.\n\nYour message was: "${text.slice(0, 200)}"`;
  return new Promise((resolve, reject) => {
    const parts = reply.match(/[\s\S]{1,40}/g);
    let i = 0;
    const t = setInterval(() => {
      if (signal.aborted) { clearInterval(t); return reject(Object.assign(new Error('Stopped'), { cancelled: true })); }
      if (i >= parts.length) { clearInterval(t); return resolve(); }
      onEvent({ kind: 'chunk', text: parts[i++] });
    }, 25);
  });
}

function snapshot(id) {
  const c = load(id);
  if (!c) return null;
  const t = live.get(id);
  if (t) { const i = c.messages.findIndex((m) => m.id === t.message.id); if (i >= 0) c.messages[i] = t.message; }
  return publicConv(c);
}

/** Marks replies left pending by a server that stopped mid-answer. */
function recover() {
  for (const c of list()) {
    const conv = load(c.id);
    let changed = false;
    for (const m of conv.messages) if (m.pending) { m.pending = false; m.error = m.error || 'Interrupted: the studio server stopped while this answer was being written.'; changed = true; }
    if (changed) save(conv);
  }
}

module.exports = { assistantArgs, setBaseUrl, setGlobalListener, list, create, get, rename, remove, send, cancel, snapshot, emitter, recover, prepareWorkspace };
