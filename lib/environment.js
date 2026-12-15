'use strict';
// Detects what the user's Gemini CLI environment already provides: known project
// folders, MCP servers, skills, sub-agents and extensions. Read-only: nothing here
// ever writes into ~/.gemini or a project.
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');

const IS_WIN = process.platform === 'win32';
const BUILTIN_AGENTS = [
  { name: 'codebase_investigator', description: 'Analyzes codebases, dependencies and architecture.' },
  { name: 'cli_help', description: 'Answers questions about Gemini CLI itself.' },
  { name: 'generalist', description: 'Handles multi-step or high-output subtasks with the main agent\'s tools.' },
];

function geminiDir() {
  return path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
}
function samePath(a, b) {
  if (!a || !b) return false;
  const n = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  return IS_WIN ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
}
function inside(child, parent) {
  const c = path.resolve(child), p = path.resolve(parent);
  const rel = path.relative(IS_WIN ? p.toLowerCase() : p, IS_WIN ? c.toLowerCase() : c);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function realCase(p) {
  try { return fs.realpathSync.native(p); } catch { return p; }
}

// settings.json may contain comments; strip them outside of strings.
function readJsonc(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  let out = '', inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], d = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += d || ''; i++; } else if (c === '"') inStr = false;
    } else if (c === '"') { inStr = true; out += c; }
    else if (c === '/' && d === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; }
    else if (c === '/' && d === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; }
    else out += c;
  }
  try { return JSON.parse(out.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}

// Minimal YAML front matter reader: name / description (also folded or multi-line).
function frontMatter(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out = {};
  const ls = m[1].split(/\r?\n/);
  for (let i = 0; i < ls.length; i++) {
    const kv = ls[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v === '' || v === '|' || v === '>' || v === '>-' || v === '|-') {
      const parts = [];
      while (i + 1 < ls.length && /^\s+\S/.test(ls[i + 1])) parts.push(ls[++i].trim());
      v = parts.join(' ');
    }
    out[kv[1]] = v.replace(/^["']|["']$/g, '');
  }
  return out;
}

// ---------- project folders ----------
/** The folder used when a workflow does not name one: where `gemini` starts in a new terminal. */
function defaultProjectDir() {
  return os.homedir();
}

/** Project folders Gemini CLI knows about and that exist on this machine. */
function knownProjects() {
  const g = geminiDir();
  const found = new Map();
  const add = (p, source) => {
    if (!p || !isDir(p)) return;
    const real = realCase(p);
    if (inside(real, store.DIRS.data)) return; // the studio's own block workspaces
    const key = IS_WIN ? real.toLowerCase() : real;
    if (!found.has(key)) found.set(key, { path: real, name: path.basename(real) || real, source });
  };
  const projects = store.readJson(path.join(g, 'projects.json'), null);
  if (projects && projects.projects) for (const p of Object.keys(projects.projects)) add(p, 'Gemini project history');
  let tmp = [];
  try { tmp = fs.readdirSync(path.join(g, 'tmp')); } catch {}
  for (const d of tmp) {
    try { add(fs.readFileSync(path.join(g, 'tmp', d, '.project_root'), 'utf8').trim(), 'Gemini project history'); } catch {}
  }
  const trusted = store.readJson(process.env.GEMINI_CLI_TRUSTED_FOLDERS_PATH || path.join(g, 'trustedFolders.json'), null);
  if (trusted && typeof trusted === 'object') {
    for (const [p, level] of Object.entries(trusted)) if (level !== 'DO_NOT_TRUST') add(p, 'Trusted folder');
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- capabilities ----------
function extensions() {
  const root = path.join(geminiDir(), 'extensions');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch {}
  const out = [];
  for (const d of dirs) {
    const dir = path.join(root, d);
    const manifest = readJsonc(path.join(dir, 'gemini-extension.json'));
    if (!manifest) continue;
    out.push({ name: manifest.name || d, version: manifest.version || '', description: manifest.description || '', dir, manifest });
  }
  return out;
}

function skillsIn(dir, source, scope) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  const out = [];
  for (const n of names) {
    const file = path.join(dir, n, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const fm = frontMatter(file) || {};
    out.push({ name: fm.name || n, description: fm.description || '', source, scope, dir: path.join(dir, n) });
  }
  return out;
}
function agentsIn(dir, source, scope) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.md')) continue;
    const file = path.join(dir, n);
    const fm = frontMatter(file) || {};
    if (fm.kind === 'remote') continue;
    out.push({ name: fm.name || n.slice(0, -3), description: fm.description || '', source, scope, file });
  }
  return out;
}
function mcpSummary(conf) {
  if (!conf || typeof conf !== 'object') return '';
  if (conf.httpUrl) return 'HTTP ' + conf.httpUrl;
  if (conf.url) return 'SSE ' + conf.url;
  if (conf.command) return [conf.command, ...(conf.args || [])].join(' ').slice(0, 120);
  return '';
}

/**
 * Everything Gemini CLI would load for a session in `projectDir`, by name.
 * Later sources override earlier ones, as in Gemini CLI: built-in < extension < user < project.
 */
function detect(projectDir) {
  const g = geminiDir();
  const home = os.homedir();
  const proj = projectDir && isDir(projectDir) && !samePath(projectDir, home) ? projectDir : null;
  const exts = extensions();
  const byName = (list) => { const m = new Map(); for (const it of list) m.set(it.name, it); return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)); };

  const builtinDir = (() => {
    try { return path.join(path.dirname(require.resolve('@google/gemini-cli/package.json', { paths: [store.ROOT] })), 'bundle', 'builtin'); } catch { return null; }
  })();
  const skills = byName([
    ...(builtinDir ? skillsIn(builtinDir, 'Built into Gemini CLI', 'builtin') : []),
    ...exts.flatMap((e) => skillsIn(path.join(e.dir, 'skills'), 'Extension: ' + e.name, 'extension')),
    ...skillsIn(path.join(g, 'skills'), 'User (~/.gemini/skills)', 'user'),
    ...skillsIn(path.join(home, '.agents', 'skills'), 'User (~/.agents/skills)', 'user'),
    ...(proj ? skillsIn(path.join(proj, '.gemini', 'skills'), 'Project (.gemini/skills)', 'project') : []),
    ...(proj ? skillsIn(path.join(proj, '.agents', 'skills'), 'Project (.agents/skills)', 'project') : []),
  ]);
  const subagents = byName([
    ...BUILTIN_AGENTS.map((a) => ({ ...a, source: 'Built into Gemini CLI', scope: 'builtin' })),
    ...exts.flatMap((e) => agentsIn(path.join(e.dir, 'agents'), 'Extension: ' + e.name, 'extension')),
    ...agentsIn(path.join(g, 'agents'), 'User (~/.gemini/agents)', 'user'),
    ...(proj ? agentsIn(path.join(proj, '.gemini', 'agents'), 'Project (.gemini/agents)', 'project') : []),
  ]);
  const mcp = [];
  for (const e of exts) for (const [name, conf] of Object.entries(e.manifest.mcpServers || {})) mcp.push({ name, source: 'Extension: ' + e.name, scope: 'extension', summary: mcpSummary(conf) });
  const userSettings = readJsonc(path.join(g, 'settings.json')) || {};
  for (const [name, conf] of Object.entries(userSettings.mcpServers || {})) mcp.push({ name, source: 'User settings', scope: 'user', summary: mcpSummary(conf), config: conf });
  if (proj) {
    const ps = readJsonc(path.join(proj, '.gemini', 'settings.json')) || {};
    for (const [name, conf] of Object.entries(ps.mcpServers || {})) mcp.push({ name, source: 'Project settings', scope: 'project', summary: mcpSummary(conf), config: conf });
  }
  return {
    geminiDir: g,
    projectDir: proj,
    skills,
    subagents,
    mcpServers: byName(mcp),
    extensions: exts.map(({ name, version, description }) => ({ name, version, description, source: 'Installed extension', scope: 'extension' })),
  };
}

/** Same as detect(), without file paths or MCP configs: what the browser may see. */
function publicDetect(projectDir) {
  const d = detect(projectDir);
  const strip = (list) => list.map(({ name, description, source, scope, summary }) => ({ name, description, source, scope, summary }));
  return { geminiDir: d.geminiDir, projectDir: d.projectDir, skills: strip(d.skills), subagents: strip(d.subagents), mcpServers: strip(d.mcpServers), extensions: strip(d.extensions) };
}

module.exports = { geminiDir, defaultProjectDir, knownProjects, detect, publicDetect, samePath, inside, frontMatter, readJsonc };
