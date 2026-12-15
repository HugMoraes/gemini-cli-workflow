'use strict';
/* In-app documentation viewer: loads docs/*.md from the server and renders them
   with a small Markdown-to-DOM converter (no HTML strings, so nothing to sanitize). */

const Docs = { list: null, file: null };
const slugify = (t) => t.toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const mk = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };

function mdInline(text, into) {
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))|(\*[^*\s][^*]*\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) into.append(text.slice(last, m.index));
    const tok = m[0];
    if (m[1]) into.append(mk('code', null, tok.slice(1, -1)));
    else if (m[2]) { const b = mk('strong'); mdInline(tok.slice(2, -2), b); into.append(b); }
    else if (m[4]) { const i = mk('em'); mdInline(tok.slice(1, -1), i); into.append(i); }
    else {
      const [, label, url] = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const a = mk('a');
      mdInline(label, a);
      if (/^https?:/.test(url)) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      else {
        const [file, anchor] = url.split('#');
        a.href = '#';
        a.addEventListener('click', (e) => { e.preventDefault(); openDocs(file || Docs.file, anchor); });
      }
      into.append(a);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) into.append(text.slice(last));
  return into;
}

function mdRender(src) {
  const out = document.createDocumentFragment();
  const lines = src.replace(/\r/g, '').split('\n');
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const isList = (l) => /^(\s*)([-*]|\d+\.)\s+/.test(l);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) {
      const buf = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) buf.push(lines[i]);
      i++;
      const pre = mk('pre');
      pre.append(mk('code', null, buf.join('\n')));
      out.append(pre);
      continue;
    }
    const hd = line.match(/^(#{1,4})\s+(.*)$/);
    if (hd) {
      const el = mdInline(hd[2], mk('h' + hd[1].length));
      el.id = 'doc-' + slugify(hd[2]);
      out.append(el);
      i++;
      continue;
    }
    if (/^---+\s*$/.test(line)) { out.append(mk('hr')); i++; continue; }
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const table = mk('table');
      const head = mk('tr');
      for (const c of cells(line)) head.append(mdInline(c, mk('th')));
      table.append(head);
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
        const tr = mk('tr');
        for (const c of cells(lines[i])) tr.append(mdInline(c, mk('td')));
        table.append(tr);
      }
      const box = mk('div', 'tablewrap');
      box.append(table);
      out.append(box);
      continue;
    }
    if (line.startsWith('>')) {
      const buf = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) buf.push(lines[i].replace(/^>\s?/, ''));
      const q = mk('blockquote');
      q.append(mdRender(buf.join('\n')));
      out.append(q);
      continue;
    }
    if (isList(line)) {
      // Lists, with one level of nesting by indentation.
      const stack = [];
      for (; i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && stack.length)); i++) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
        if (!m) { const li = stack[stack.length - 1].list.lastElementChild; li.append(' '); mdInline(lines[i].trim(), li); continue; }
        const indent = m[1].length;
        while (stack.length && indent < stack[stack.length - 1].indent) stack.pop();
        if (!stack.length || indent > stack[stack.length - 1].indent) {
          const list = mk(/\d/.test(m[2]) ? 'ol' : 'ul');
          if (list.tagName === 'OL') list.start = parseInt(m[2], 10); // lists interrupted by code blocks keep their numbering
          if (stack.length) stack[stack.length - 1].list.lastElementChild.append(list); else out.append(list);
          stack.push({ indent, list });
        }
        stack[stack.length - 1].list.append(mdInline(m[3], mk('li')));
      }
      continue;
    }
    const buf = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>|\s*\|)/.test(lines[i]) && !isList(lines[i]); i++) buf.push(lines[i].trim());
    out.append(mdInline(buf.join(' '), mk('p')));
  }
  return out;
}

async function openDocs(file, anchor) {
  const box = document.getElementById('docs');
  if (!Docs.list) {
    try { Docs.list = await (await fetch('/api/docs')).json(); } catch { Docs.list = []; }
  }
  box.hidden = false;
  const doc = Docs.list.find((d) => d.file === file) || Docs.list.find((d) => d.file === Docs.file) || Docs.list[0];
  const page = document.getElementById('docsPage');
  if (!doc) { page.replaceChildren(mk('p', null, 'No documentation files were found in the docs folder.')); return; }
  if (Docs.file !== doc.file || !page.firstChild) {
    Docs.file = doc.file;
    page.replaceChildren(mdRender(doc.text));
  }
  docsNav();
  const target = anchor && document.getElementById('doc-' + anchor);
  if (target) target.scrollIntoView({ block: 'start' });
  else if (!anchor) page.scrollTop = 0;
}

function docsNav(results) {
  const nav = document.getElementById('docsNav');
  const kids = [];
  const link = (label, file, anchor, cls) => {
    const a = mk('a', cls, label);
    a.href = '#';
    a.addEventListener('click', (e) => { e.preventDefault(); openDocs(file, anchor); });
    return a;
  };
  if (results) {
    kids.push(mk('div', 'navhead', results.length ? `${results.length} match${results.length === 1 ? '' : 'es'}` : 'No matches'));
    for (const r of results) {
      const a = link(r.doc.title + (r.heading ? ' › ' + r.heading : ''), r.doc.file, r.heading ? slugify(r.heading) : '', 'result');
      a.append(mk('small', null, r.snippet));
      kids.push(a);
    }
  } else {
    for (const d of Docs.list) {
      kids.push(link(d.title, d.file, '', d.file === Docs.file ? 'doc on' : 'doc'));
      if (d.file === Docs.file) for (const m of d.text.matchAll(/^##\s+(.+)$/gm)) kids.push(link(m[1].replace(/[`*]/g, ''), d.file, slugify(m[1]), 'sub'));
    }
  }
  nav.replaceChildren(...kids);
}

function docsSearch(term) {
  const q = term.trim().toLowerCase();
  if (q.length < 2) return docsNav();
  const results = [];
  for (const doc of Docs.list || []) {
    // Split each document into sections at its headings, then match section text.
    const parts = doc.text.split(/^(?=#{1,4}\s)/m);
    for (const part of parts) {
      const at = part.toLowerCase().indexOf(q);
      if (at < 0) continue;
      const hm = part.match(/^#{1,4}\s+(.+)$/m);
      const heading = hm ? hm[1].replace(/[`*]/g, '') : '';
      const snippet = part.slice(Math.max(0, at - 40), at + 80).replace(/\s+/g, ' ').replace(/[`*#|]/g, '');
      results.push({ doc, heading: heading === doc.title ? '' : heading, snippet: '…' + snippet + '…' });
      if (results.length >= 40) return docsNav(results);
    }
  }
  docsNav(results);
}

document.getElementById('docsClose').addEventListener('click', () => { document.getElementById('docs').hidden = true; });
document.getElementById('docsSearch').addEventListener('input', (e) => docsSearch(e.target.value));
document.addEventListener('keydown', (e) => {
  const box = document.getElementById('docs');
  if (e.key === 'Escape' && !box.hidden) { box.hidden = true; e.stopPropagation(); }
}, true);
