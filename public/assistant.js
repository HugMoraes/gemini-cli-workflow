'use strict';
/* The Gemini assistant: a floating, minimizable chat window with several conversations.
   Uses h(), api(), toast(), confirmBox() from app.js and mdRender() from docs.js. */
window.Assistant = (() => {
  const root = document.getElementById('assistant');
  const tabsEl = root.querySelector('.asst-tabs');
  const msgsEl = root.querySelector('.asst-msgs');
  const form = root.querySelector('.asst-form');
  const input = form.querySelector('textarea');
  const stopBtn = form.querySelector('[data-act="stop"]');
  const sendBtn = form.querySelector('[data-act="send"]');
  const ctxEl = form.querySelector('.asst-ctx');
  const launcher = document.getElementById('asstLauncher');
  const A = { convs: [], active: null, conv: null, es: null, ui: { open: false, x: null, y: null, w: 440, hgt: 560 } };
  try { Object.assign(A.ui, JSON.parse(localStorage.getItem('gcw.assistant') || '{}')); } catch {}
  const saveUi = () => { try { localStorage.setItem('gcw.assistant', JSON.stringify(A.ui)); } catch {} };
  const SUGGESTIONS = [
    'Create a workflow where three agents review a text in parallel and a fourth merges their findings',
    'How do I run one workflow for every task in a list?',
    'Explain the blocks in the workflow I have open',
    'Why did the last run of this workflow fail?',
  ];

  // ---------- window ----------
  function place() {
    const w = Math.min(A.ui.w, window.innerWidth - 16), hh = Math.min(A.ui.hgt, window.innerHeight - 70);
    const x = A.ui.x == null ? window.innerWidth - w - 16 : Math.max(0, Math.min(A.ui.x, window.innerWidth - w));
    const y = A.ui.y == null ? window.innerHeight - hh - 16 : Math.max(48, Math.min(A.ui.y, window.innerHeight - 60));
    Object.assign(root.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
  }
  function show(open) {
    A.ui.open = open;
    saveUi();
    root.hidden = !open;
    launcher.hidden = open;
    if (open) { place(); start(); setTimeout(() => input.focus(), 30); paintCtx(); }
  }
  function busyAny() { return A.convs.some((c) => c.busy); }
  function paintLauncher() { launcher.querySelector('.asst-busy').hidden = !busyAny(); }

  // Drag the window by its header.
  root.querySelector('.asst-head').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, .asst-tab')) return;
    const r = root.getBoundingClientRect();
    const off = { x: e.clientX - r.left, y: e.clientY - r.top };
    const head = e.currentTarget;
    head.setPointerCapture(e.pointerId);
    const move = (ev) => { A.ui.x = ev.clientX - off.x; A.ui.y = ev.clientY - off.y; place(); };
    const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); saveUi(); };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
  });
  // Remember the size after the user resizes it (CSS resize handle).
  new ResizeObserver(() => {
    if (root.hidden) return;
    const r = root.getBoundingClientRect();
    if (r.width > 200 && r.height > 200) { A.ui.w = Math.round(r.width); A.ui.hgt = Math.round(r.height); saveUi(); }
  }).observe(root);
  window.addEventListener('resize', () => { if (!root.hidden) place(); });

  // ---------- conversations ----------
  let started = false;
  async function start() {
    if (started) return;
    started = true;
    await loadList();
    const last = localStorage.getItem('gcw.assistant.active');
    if (A.convs.length) await activate(A.convs.some((c) => c.id === last) ? last : A.convs[A.convs.length - 1].id);
    else await newConversation();
  }
  async function loadList() {
    A.convs = await api('GET', '/api/assistant/conversations');
    paintTabs();
    paintLauncher();
  }
  function paintTabs() {
    tabsEl.replaceChildren(...A.convs.map((c) => h('div', { class: 'asst-tab' + (c.id === A.active ? ' on' : ''), role: 'tab', title: c.title + '\nDouble-click to rename', onclick: () => activate(c.id), ondblclick: () => rename(c) },
      c.busy ? h('span', { class: 'asst-spin' }) : null,
      h('span', { class: 'asst-tab-t' }, c.title),
      h('button', { class: 'asst-x', title: 'Close and delete this conversation', onclick: (e) => { e.stopPropagation(); closeConversation(c); } }, '×'))));
    const on = tabsEl.querySelector('.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function newConversation() {
    const c = await api('POST', '/api/assistant/conversations');
    A.convs.push({ id: c.id, title: c.title, busy: false });
    await activate(c.id);
  }
  async function rename(c) {
    const t = prompt('Rename conversation', c.title);
    if (!t || !t.trim()) return;
    await api('PATCH', '/api/assistant/conversations/' + c.id, { title: t.trim() });
    c.title = t.trim();
    if (A.conv && A.conv.id === c.id) A.conv.title = c.title;
    paintTabs();
  }
  async function closeConversation(c) {
    const ok = await confirmBox('Close this conversation for good?',
      `"${c.title}" will be deleted, together with its Gemini session. It cannot be opened again.`, 'Delete conversation', true);
    if (!ok) return;
    await api('DELETE', '/api/assistant/conversations/' + c.id);
    const i = A.convs.findIndex((x) => x.id === c.id);
    A.convs.splice(i, 1);
    if (A.active === c.id) {
      A.active = null;
      if (A.convs.length) await activate(A.convs[Math.max(0, i - 1)].id);
      else await newConversation();
    } else paintTabs();
  }
  function activate(id) {
    if (A.es) { A.es.close(); A.es = null; }
    A.active = id;
    try { localStorage.setItem('gcw.assistant.active', id); } catch {}
    paintTabs();
    A.conv = null;
    msgsEl.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
    return new Promise((resolve) => {
      const es = (A.es = new EventSource(`/api/assistant/conversations/${id}/events`));
      es.onmessage = (m) => { onEvent(JSON.parse(m.data)); resolve(); };
      es.onerror = () => resolve();
    });
  }

  // ---------- live events of the active conversation ----------
  function onEvent(e) {
    if (e.type === 'snapshot') { A.conv = e.conversation; return paintAll(); }
    const c = A.conv;
    if (!c) return;
    if (e.type === 'message') { if (!c.messages.some((m) => m.id === e.message.id)) c.messages.push(e.message); paintAll(); }
    else if (e.type === 'chunk') { const m = c.messages.find((x) => x.id === e.messageId); if (m) { m.text += e.text; paintSoon(m); } }
    else if (e.type === 'tool') {
      const m = c.messages.find((x) => x.id === e.messageId);
      if (m) { const i = m.tools.findIndex((t) => t.id === e.tool.id); i >= 0 ? (m.tools[i] = e.tool) : m.tools.push(e.tool); paintSoon(m); }
    } else if (e.type === 'done') { const i = c.messages.findIndex((x) => x.id === e.message.id); if (i >= 0) c.messages[i] = e.message; paintAll(); }
    else if (e.type === 'busy') {
      c.busy = e.busy;
      const item = A.convs.find((x) => x.id === c.id);
      if (item) { item.busy = e.busy; if (e.title) item.title = e.title; }
      paintTabs(); paintLauncher(); paintForm();
    }
  }
  // Busy state of conversations that are not open (global server events).
  function onGlobal(e) {
    const item = A.convs.find((x) => x.id === e.id);
    if (item) { item.busy = e.busy; if (e.title) item.title = e.title; paintTabs(); }
    paintLauncher();
    if (!e.busy && !A.ui.open && item) toast(`The assistant finished answering in "${item.title}".`, { label: 'Open', run: () => { show(true); activate(e.id); } });
  }

  // ---------- rendering ----------
  const pending = new Set();
  let raf = 0;
  function paintSoon(m) {
    pending.add(m.id);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const id of pending) {
        const msg = A.conv && A.conv.messages.find((x) => x.id === id);
        const el = msgsEl.querySelector(`[data-mid="${id}"]`);
        if (msg && el) el.replaceWith(messageEl(msg));
      }
      pending.clear();
      stick();
    });
  }
  function stick() {
    if (msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 120) msgsEl.scrollTop = msgsEl.scrollHeight;
  }
  function messageEl(m) {
    if (m.role === 'user') return h('div', { class: 'msg user', 'data-mid': m.id }, h('div', { class: 'bubble' }, m.text));
    const body = h('div', { class: 'bubble md' });
    if (m.text) body.append(mdRender(m.text));
    else if (m.pending) body.append(h('span', { class: 'typing' }, h('i'), h('i'), h('i')));
    const tools = (m.tools || []).length
      ? h('details', { class: 'msg-tools', open: m.pending && m.tools.some((t) => t.status === 'running') },
        h('summary', null, `${m.tools.length} tool call${m.tools.length === 1 ? '' : 's'}`),
        m.tools.map((t) => h('div', { class: 'tool' }, h('span', { class: t.status === 'success' ? 'ok' : t.status === 'error' ? 'bad' : '' }, t.status === 'success' ? '✓ ' : t.status === 'error' ? '✕ ' : '… '), h('b', null, t.name), ' ', t.args)))
      : null;
    return h('div', { class: 'msg bot', 'data-mid': m.id }, tools, body,
      m.note ? h('div', { class: 'hint' }, m.note) : null,
      m.error ? h('div', { class: 'banner error' }, m.error) : null);
  }
  function paintAll() {
    const c = A.conv;
    if (!c) return;
    if (!c.messages.length) {
      msgsEl.replaceChildren(h('div', { class: 'asst-empty' },
        h('p', null, h('b', null, 'Gemini assistant'), ' — it knows this studio, reads its documentation and can create and change workflows for you.'),
        h('p', { class: 'hint' }, 'It runs Gemini CLI with your usual Gemini settings, GEMINI.md, skills and MCP servers, plus its own skills: studio-guide, workflow-builder and workflow-runner. It sees which workflow and block you have open.'),
        h('div', { class: 'asst-sugg' }, SUGGESTIONS.map((s) => h('button', { class: 'small', type: 'button', onclick: () => { input.value = s; input.focus(); } }, s)))));
    } else {
      msgsEl.replaceChildren(...c.messages.map(messageEl));
      msgsEl.scrollTop = msgsEl.scrollHeight;
    }
    paintForm();
  }
  function paintForm() {
    const busy = !!(A.conv && A.conv.busy);
    stopBtn.hidden = !busy;
    sendBtn.disabled = busy;
    input.placeholder = busy ? 'The assistant is answering… you can type your next message.' : 'Ask about the studio or describe a workflow to build…  (Enter to send, Shift+Enter for a new line)';
  }
  function paintCtx() {
    const c = window.studioContext ? window.studioContext() : {};
    ctxEl.textContent = c.workflowName ? `Sees: ${c.workflowName}${c.blockName ? ' › ' + c.blockName : ''}` : '';
  }

  // ---------- sending ----------
  async function send() {
    const text = input.value.trim();
    if (!text || !A.conv || A.conv.busy) return;
    input.value = '';
    try {
      await api('POST', `/api/assistant/conversations/${A.conv.id}/messages`, { text, context: window.studioContext ? window.studioContext() : {} });
    } catch (e) {
      input.value = text;
      toast('Could not send: ' + e.message);
    }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  input.addEventListener('focus', paintCtx);
  stopBtn.addEventListener('click', () => A.conv && api('POST', `/api/assistant/conversations/${A.conv.id}/cancel`));
  root.querySelector('[data-act="new"]').addEventListener('click', newConversation);
  root.querySelector('[data-act="min"]').addEventListener('click', () => show(false));
  launcher.addEventListener('click', () => show(true));
  document.getElementById('btnAssistant').addEventListener('click', () => show(root.hidden));
  // Keyboard shortcuts typed inside the window must not reach the canvas.
  root.addEventListener('keydown', (e) => e.stopPropagation());

  document.addEventListener('studio-ready', async () => {
    if (A.ui.open) show(true);
    else {
      launcher.hidden = false;
      try { A.convs = await api('GET', '/api/assistant/conversations'); paintLauncher(); } catch {}
    }
  });
  return { show, onGlobal, isOpen: () => !root.hidden };
})();
