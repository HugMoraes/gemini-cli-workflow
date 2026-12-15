'use strict';
/* Guided tour: highlights one part of the screen at a time with an explanation.
   Starts on the first visit; the "Tutorial" button in the top bar replays it. */
window.Tour = (() => {
  const root = document.getElementById('tour');
  const spot = root.querySelector('.tour-spot');
  const card = root.querySelector('.tour-card');
  const KEY = 'gcw.tour.done';
  const firstNode = (type) => (S.wf ? S.wf.nodes.find((n) => n.type === type) : null);
  const selectFirst = (type) => { const n = firstNode(type); if (n) select({ kind: 'node', id: n.id }); };

  const STEPS = [
    { title: 'Welcome to Workflow Studio', text: 'This short tour shows where everything is. Use <b>Next</b> and <b>Back</b> to move through it, or <b>Skip tutorial</b> to close it. You can take it again any time with the <b>Tutorial</b> button at the top.' },
    { target: '#wfSelect', title: 'Your workflows', text: 'Every workflow is saved automatically as you edit. Pick one here. <b>New</b>, <b>Duplicate</b> and <b>Delete</b> are right next to it.' },
    { target: '#palette', panel: 'palette', title: 'Blocks', text: 'The building blocks. Click one, or drag it onto the canvas. <b>Gemini agent</b> runs Gemini CLI with its own prompt and context; <b>Workflow</b> reuses another workflow; <b>For each</b> runs a workflow once per item of a list.' },
    { target: '#canvasWrap', title: 'The canvas', text: 'Your workflow. Drag blocks to move them. Drag from a block\'s <b>right dot</b> onto another block to connect them: the output of one becomes the input of the next. Blocks that do not wait for each other run in parallel. Scroll to zoom, drag the background to pan.' },
    { target: '#inspector', panel: 'inspector', before: () => selectFirst('agent'), title: 'Settings of the selection', text: 'Everything about the selected block: for an agent, its prompt, model, approval mode, folder, context, and the skills, sub-agents and MCP servers it may use. Click the empty canvas to see the workflow\'s own settings, such as its <b>project directory</b>.' },
    { target: '#inspector details:has(.inrow), #inspector details[open]', panel: 'inspector', before: () => selectFirst('agent'), title: 'Named inputs', text: 'In <b>Inputs</b>, each connection into the block can be named and used on its own, like <code>{{in.request}}</code>, besides <code>{{input}}</code> which merges everything. Click a placeholder to insert it into the prompt.' },
    { target: '#btnRun', title: 'Run', text: 'Starts a run with the input typed in the bottom panel. You can press it again while a run is still going: every run is independent.' },
    { target: '#dock', panel: 'dock', before: () => setTab('run'), title: 'The bottom panel', text: '<b>Run</b> holds the input and the result. <b>Block output</b> shows what the selected block did, its tool calls and log. <b>Trigger</b> lists commands to start this workflow from a terminal or a script.' },
    { target: '#dockTabs [data-tab="runs"]', panel: 'dock', title: 'Runs', text: 'Every run, live and past, including runs started by schedules and nested workflows. Open any run to see it on the canvas, or stop it.' },
    { target: '#btnSchedules', title: 'Schedules', text: 'Run a workflow automatically: every 10 minutes, every Monday at 9:00, or on a cron expression. Schedules fire while the studio server is running.' },
    { target: '#btnAssistant', title: 'Gemini assistant', text: 'A chat with Gemini that knows this studio and its documentation, and can create and change workflows for you. It opens as a floating window you can move, resize and minimize, with several conversations side by side.' },
    { target: '#btnSettings', title: 'Gemini CLI and settings', text: 'Shows whether Gemini CLI was found and signed in. When it is not, runs use the <b>mock engine</b>, which only simulates answers. Add your API key or sign-in here.' },
    { target: '.splitter[data-panel="inspector"]', title: 'Resize and hide panels', text: 'Drag the edges between panels to resize them. Click the small arrow, or double-click the edge, to hide or show a panel. The bottom panel has its own ▾ button and a draggable top edge.' },
    { target: '#btnDocs', title: 'Documentation', text: 'The full manual, searchable. Each block\'s settings also have a <b>? Help</b> button that opens the right page.' },
    { target: '#btnTour', title: 'That\'s it', text: 'Press <b>Tutorial</b> to see this tour again. Have fun building!' },
  ];
  let i = 0;

  function targetEl(step) {
    if (!step.target) return null;
    for (const sel of step.target.split(/,\s*(?![^()]*\))/)) {
      let el = null;
      try { el = document.querySelector(sel); } catch {}
      if (el && el.getClientRects().length) return el;
    }
    return null;
  }
  function show(n) {
    i = Math.max(0, Math.min(STEPS.length - 1, n));
    const step = STEPS[i];
    if (step.panel && window.Panels) Panels.ensureOpen(step.panel);
    try { if (step.before) step.before(); } catch {}
    requestAnimationFrame(() => requestAnimationFrame(() => position(step)));
    root.querySelector('.tour-step').textContent = `Step ${i + 1} of ${STEPS.length}`;
    root.querySelector('.tour-title').textContent = step.title;
    root.querySelector('.tour-text').innerHTML = step.text; // fixed, trusted text from STEPS
    root.querySelector('[data-tour="back"]').disabled = i === 0;
    root.querySelector('[data-tour="next"]').textContent = i === STEPS.length - 1 ? 'Finish' : 'Next';
  }
  function position(step) {
    const el = targetEl(step);
    const vw = window.innerWidth, vh = window.innerHeight;
    if (el) el.scrollIntoView({ block: 'nearest' });
    const r = el ? el.getBoundingClientRect() : null;
    if (!r) {
      spot.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`;
      card.style.left = Math.round((vw - card.offsetWidth) / 2) + 'px';
      card.style.top = Math.round((vh - card.offsetHeight) / 2) + 'px';
      return;
    }
    const pad = 6;
    const box = { l: Math.max(4, r.left - pad), t: Math.max(4, r.top - pad), w: Math.min(vw - 8, r.width + pad * 2), h: Math.min(vh - 8, r.height + pad * 2) };
    spot.style.cssText = `left:${box.l}px;top:${box.t}px;width:${box.w}px;height:${box.h}px`;
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
    // Prefer below, then above, then right, then left of the highlighted area.
    const options = [
      { x: box.l, y: box.t + box.h + gap, ok: box.t + box.h + gap + ch < vh },
      { x: box.l, y: box.t - gap - ch, ok: box.t - gap - ch > 0 },
      { x: box.l + box.w + gap, y: box.t, ok: box.l + box.w + gap + cw < vw },
      { x: box.l - gap - cw, y: box.t, ok: box.l - gap - cw > 0 },
    ];
    const o = options.find((p) => p.ok) || { x: (vw - cw) / 2, y: (vh - ch) / 2 };
    card.style.left = Math.round(Math.max(8, Math.min(o.x, vw - cw - 8))) + 'px';
    card.style.top = Math.round(Math.max(8, Math.min(o.y, vh - ch - 8))) + 'px';
  }
  function start() {
    if (document.getElementById('dlg').open) document.getElementById('dlg').close();
    document.getElementById('docs').hidden = true;
    root.hidden = false;
    show(0);
    root.querySelector('[data-tour="next"]').focus();
  }
  function end() {
    root.hidden = true;
    try { localStorage.setItem(KEY, '1'); } catch {}
  }
  root.querySelector('[data-tour="next"]').addEventListener('click', () => (i === STEPS.length - 1 ? end() : show(i + 1)));
  root.querySelector('[data-tour="back"]').addEventListener('click', () => show(i - 1));
  root.querySelector('[data-tour="skip"]').addEventListener('click', end);
  document.addEventListener('keydown', (e) => {
    if (root.hidden) return;
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight') show(i + 1);
    else if (e.key === 'ArrowLeft') show(i - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener('resize', () => { if (!root.hidden) position(STEPS[i]); });
  document.getElementById('btnTour').addEventListener('click', start);
  document.addEventListener('studio-ready', () => {
    let done = false;
    try { done = localStorage.getItem(KEY) === '1'; } catch {}
    if (!done) setTimeout(start, 400);
  });
  return { start, end, steps: STEPS.length };
})();
