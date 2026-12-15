'use strict';
/* Resizable, collapsible panels: Blocks (left), settings (right), bottom dock.
   Sizes and hidden/shown state are remembered in this browser. */
window.Panels = (() => {
  const LIMITS = { palette: [140, 420], inspector: [260, 720], dock: [120, 0.75] };
  const DEFAULT = { palette: 190, inspector: 350, dock: 270, hidden: {} };
  let st;
  try { st = { ...DEFAULT, ...JSON.parse(localStorage.getItem('gcw.panels') || '{}') }; } catch { st = { ...DEFAULT }; }
  st.hidden = st.hidden || {};
  const save = () => { try { localStorage.setItem('gcw.panels', JSON.stringify(st)); } catch {} };
  const root = document.documentElement;
  const clamp = (name, v) => {
    const [lo, hi] = LIMITS[name];
    const max = hi < 1 ? window.innerHeight * hi : hi;
    return Math.round(Math.max(lo, Math.min(max, v)));
  };

  function apply() {
    root.style.setProperty('--palette-w', st.palette + 'px');
    root.style.setProperty('--inspector-w', st.inspector + 'px');
    root.style.setProperty('--dock-h', st.dock + 'px');
    for (const p of ['palette', 'inspector', 'dock']) document.body.classList.toggle('hide-' + p, !!st.hidden[p]);
    document.querySelector('[data-panel="palette"].split-btn').textContent = st.hidden.palette ? '›' : '‹';
    document.querySelector('[data-panel="inspector"].split-btn').textContent = st.hidden.inspector ? '‹' : '›';
    const dt = document.getElementById('dockToggle');
    dt.textContent = st.hidden.dock ? '▴' : '▾';
    document.getElementById('dock').classList.toggle('collapsed', !!st.hidden.dock);
  }
  function toggle(name, show) {
    st.hidden[name] = show === undefined ? !st.hidden[name] : !show;
    apply();
    save();
  }
  /** Makes sure a panel is visible (used by the tutorial). */
  function ensureOpen(name) { if (st.hidden[name]) toggle(name, true); }

  for (const sp of document.querySelectorAll('.splitter')) {
    const name = sp.dataset.panel;
    let drag = null;
    sp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.split-btn')) return;
      e.preventDefault();
      drag = { moved: false };
      sp.setPointerCapture(e.pointerId);
      sp.classList.add('dragging');
      document.body.classList.add('resizing', name === 'dock' ? 'resizing-v' : 'resizing-h');
    });
    sp.addEventListener('pointermove', (e) => {
      if (!drag) return;
      drag.moved = true;
      if (st.hidden[name]) { st.hidden[name] = false; }
      const main = document.querySelector('main').getBoundingClientRect();
      if (name === 'palette') st.palette = clamp(name, e.clientX - main.left);
      else if (name === 'inspector') st.inspector = clamp(name, main.right - e.clientX);
      else st.dock = clamp(name, window.innerHeight - e.clientY);
      apply();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      sp.classList.remove('dragging');
      document.body.classList.remove('resizing', 'resizing-v', 'resizing-h');
      save();
    };
    sp.addEventListener('pointerup', end);
    sp.addEventListener('pointercancel', end);
    sp.addEventListener('dblclick', (e) => { if (!e.target.closest('.split-btn')) toggle(name); });
  }
  for (const b of document.querySelectorAll('.split-btn')) b.addEventListener('click', () => toggle(b.dataset.panel));
  document.getElementById('dockToggle').addEventListener('click', () => toggle('dock'));
  // Opening a dock tab while the dock is hidden shows it again.
  document.getElementById('dockTabs').addEventListener('click', (e) => { if (e.target.closest('[data-tab]')) ensureOpen('dock'); });
  window.addEventListener('resize', () => { st.dock = clamp('dock', st.dock); apply(); });
  apply();
  return { toggle, ensureOpen, isHidden: (n) => !!st.hidden[n] };
})();
