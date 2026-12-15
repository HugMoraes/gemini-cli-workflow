'use strict';
// Everything that touches Gemini CLI: locating it, turning a block's config
// into files + flags + env (per the Gemini CLI docs), and running it headless.
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const env = require('./environment');
const { spawnTree, killTree } = require('./processes');

const IS_WIN = process.platform === 'win32';

// ---------- small helpers ----------
function lines(text) {
  return String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}
function list(text) {
  return String(text || '').split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
}
function envLines(text) {
  const env = {};
  for (const l of lines(text)) {
    const i = l.indexOf('=');
    if (i > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(l.slice(0, i).trim())) env[l.slice(0, i).trim()] = l.slice(i + 1);
  }
  return env;
}
function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}
function slug(name, fallback) {
  const s = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}
function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

// ---------- locating the CLI ----------
function fromPackageDir(dir) {
  const pkg = store.readJson(path.join(dir, 'package.json'), null);
  if (!pkg) return null;
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && pkg.bin.gemini;
  if (!bin) return null;
  const script = path.join(dir, bin);
  return fs.existsSync(script) ? { kind: 'node', script, version: pkg.version, path: script } : null;
}

function locateGemini(settings) {
  const custom = String((settings && settings.geminiPath) || '').trim();
  if (custom) {
    if (!fs.existsSync(custom)) return null;
    if (fs.statSync(custom).isDirectory()) return fromPackageDir(custom);
    if (/\.(c|m)?js$/i.test(custom)) return { kind: 'node', script: custom, path: custom };
    return { kind: 'exe', file: custom, path: custom };
  }
  const local = fromPackageDir(path.join(store.ROOT, 'node_modules', '@google', 'gemini-cli'));
  if (local) return local;
  const names = IS_WIN ? ['gemini.cmd', 'gemini.exe', 'gemini.bat'] : ['gemini'];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const n of names) {
      const file = path.join(dir, n);
      if (!fs.existsSync(file)) continue;
      // npm's global shim sits next to (Windows) or one level above (Unix) node_modules.
      return (
        fromPackageDir(path.join(dir, 'node_modules', '@google', 'gemini-cli')) ||
        fromPackageDir(path.join(dir, '..', 'lib', 'node_modules', '@google', 'gemini-cli')) ||
        { kind: 'exe', file, path: file }
      );
    }
  }
  return null;
}

function spawnGemini(loc, args, opts) {
  if (loc.kind === 'node') return spawnTree(process.execPath, [loc.script, ...args], opts);
  if (IS_WIN && /\.(cmd|bat)$/i.test(loc.file)) {
    const q = (s) => (/[\s"&|<>^]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : s);
    return spawnTree([`"${loc.file}"`, ...args.map(q)].join(' '), [], { ...opts, shell: true });
  }
  return spawnTree(loc.file, args, opts);
}

const PERSONAL_SIGN_IN =
  'A personal Google account is signed in. Google ended Gemini CLI access for personal accounts (free, AI Pro and AI Ultra) on 18 June 2026, so this sign-in is ignored. ' +
  'Use a paid API key, Vertex AI or a company Gemini Code Assist account. If this account does have a company license, set GOOGLE_CLOUD_PROJECT or force the engine to Gemini CLI.';

// Gemini CLI uses the same "Login with Google" for personal and company accounts. Only
// the address tells them apart, and a Cloud project means a company license is in use.
function personalSignIn(gdir, env) {
  if (env.GOOGLE_CLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT_ID) return false;
  const accounts = store.readJson(path.join(gdir, 'google_accounts.json'), null);
  return /@(gmail|googlemail)\.com$/i.test(String((accounts && accounts.active) || ''));
}

// Best-effort detection of a usable auth method (docs: get-started/authentication).
// Returns { found: names of methods, warning: why a sign-in was ignored, or null }.
function detectAuth(settings) {
  const env = { ...process.env, ...((settings && settings.env) || {}) };
  const gdir = path.join(env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
  const personal = personalSignIn(gdir, env);
  const found = [];
  let ignored = false;
  const signIn = (name) => { if (personal) ignored = true; else found.push(name); };
  if (env.GEMINI_API_KEY) found.push('GEMINI_API_KEY');
  if (env.GOOGLE_GENAI_USE_VERTEXAI) found.push('Vertex AI (GOOGLE_GENAI_USE_VERTEXAI)');
  if (env.GOOGLE_GENAI_USE_GCA) signIn('Google sign-in (GOOGLE_GENAI_USE_GCA)');
  if (fs.existsSync(path.join(gdir, 'oauth_creds.json'))) signIn('cached Google sign-in');
  const user = store.readJson(path.join(gdir, 'settings.json'), null);
  const sel = user && user.security && user.security.auth && user.security.auth.selectedType;
  if (sel && !found.length) {
    if (sel === 'oauth-personal') signIn('settings.json auth: ' + sel);
    else found.push('settings.json auth: ' + sel);
  }
  return { found, warning: ignored && !found.length ? PERSONAL_SIGN_IN : null };
}

function status(settings) {
  const loc = locateGemini(settings);
  const { found: auth, warning: authWarning } = detectAuth(settings);
  const want = settings.engine || 'auto';
  const engine = want === 'auto' ? (loc && auth.length ? 'gemini' : 'mock') : want;
  return { found: !!loc, path: loc ? loc.path : null, version: loc ? loc.version || null : null, auth, authWarning, engineSetting: want, engine };
}

// ---------- block config -> invocation plan ----------
function subagentFile(sa) {
  const fm = ['---', 'name: ' + slug(sa.name, 'agent'), 'description: ' + JSON.stringify(String(sa.description || sa.name || 'Sub-agent')), 'kind: local'];
  const tools = list(sa.tools);
  if (tools.length) fm.push('tools:', ...tools.map((t) => '  - ' + JSON.stringify(t)));
  if (sa.model) fm.push('model: ' + JSON.stringify(String(sa.model)));
  for (const [k, key] of [['temperature', 'temperature'], ['maxTurns', 'max_turns'], ['timeoutMins', 'timeout_mins']]) {
    if (sa[k] !== undefined && sa[k] !== '' && !isNaN(Number(sa[k]))) fm.push(key + ': ' + Number(sa[k]));
  }
  fm.push('---', '');
  return fm.join('\n') + String(sa.prompt || '') + '\n';
}

function skillFile(sk) {
  return ['---', 'name: ' + slug(sk.name, 'skill'), 'description: ' + JSON.stringify(String(sk.description || sk.name || 'Skill')), '---', '', String(sk.body || ''), ''].join('\n');
}

function policyFile(allow, deny, extra = []) {
  const rule = (tools, decision, priority, argsPattern) =>
    ['[[rule]]', 'toolName = ' + JSON.stringify(tools), argsPattern ? 'argsPattern = ' + JSON.stringify(argsPattern) : null, `decision = "${decision}"`, 'priority = ' + priority, '']
      .filter((l) => l !== null).join('\n');
  let out = '# Generated by gemini-cli-workflow for one block. See docs: reference/policy-engine\n\n';
  if (allow.length) out += rule(allow, 'allow', 100) + '\n';
  if (deny.length) out += rule(deny, 'deny', 200) + '\n';
  // Detected skills / sub-agents switched off on the block, matched by name.
  for (const r of extra) out += rule(r.tool, 'deny', 300, r.argsPattern) + '\n';
  return out;
}

function stateDir(workflowId, nodeId) {
  return path.join(store.DIRS.workspaces, workflowId, nodeId);
}

/**
 * Pure function: describes exactly what will be written and executed for an
 * agent block. Nothing touches disk until materialize(plan).
 */
/** The workflow's project folder: the one it names, or Gemini's default (see environment.js). */
function projectDirOf(workflow) {
  return String((workflow.defaults && workflow.defaults.cwd) || '').trim() || env.defaultProjectDir();
}

function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    let names = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(p);
    }
  };
  walk(dir);
  return out;
}
const reEscape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildInvocation(workflow, node, prompt, settings, opts = {}) {
  const cfg = node.config || {};
  const lib = workflow.library || {};
  const sdir = stateDir(workflow.id, node.id);
  const explicitProject = String((workflow.defaults && workflow.defaults.cwd) || '').trim();
  const isolated = cfg.workspace !== 'directory'; // default: private folder
  const plan = { files: [], wipe: [], notes: [], args: ['--output-format', 'stream-json'], env: {}, envDisplay: {}, manifest: null };

  let cwd;
  const include = lines(cfg.includeDirectories);
  if (isolated) {
    cwd = path.join(sdir, 'ws');
    if (explicitProject && !include.includes(explicitProject)) include.unshift(explicitProject);
  } else {
    cwd = String(cfg.cwd || '').trim() || projectDirOf(workflow);
    if (!fs.existsSync(cwd)) throw new Error('Working directory does not exist: ' + cwd);
    if (!String(cfg.cwd || '').trim() && !explicitProject) plan.notes.push('No project directory is set, so Gemini\'s default folder is used: ' + cwd);
  }
  plan.cwd = cwd;

  // What the user's Gemini environment provides for this folder (user, project, extensions, built-in).
  const detected = opts.detected || env.detect(isolated ? explicitProject : cwd);
  const off = (key) => new Set(Array.isArray(cfg[key]) ? cfg[key] : []);
  const offSkills = off('disabledSkills'), offAgents = off('disabledAgents'), offMcp = off('disabledMcp'), offExt = off('disabledExtensions');

  const pick = (items, ids) => (items || []).filter((it) => (ids || []).includes(it.id));
  const subagents = pick(lib.subagents, cfg.subagents);
  const skills = pick(lib.skills, cfg.skills);
  const mcps = pick(lib.mcpServers, cfg.mcpServers);

  // Sub-agents and skills are discovered from <workspace>/.gemini/agents and /skills.
  const gdir = path.join(cwd, '.gemini');
  if (!isolated && (subagents.length || skills.length) && env.samePath(gdir, env.geminiDir())) {
    throw new Error('This block runs in your home folder, whose .gemini folder holds your personal Gemini settings. Library sub-agents and skills are not written there. Choose a project directory for the workflow, or switch this block to the Isolated workspace.');
  }
  if (isolated) plan.wipe.push(path.join(gdir, 'agents'), path.join(gdir, 'skills'));
  for (const sa of subagents) plan.files.push({ path: path.join(gdir, 'agents', slug(sa.name, 'agent') + '.md'), content: subagentFile(sa) });
  for (const sk of skills) plan.files.push({ path: path.join(gdir, 'skills', slug(sk.name, 'skill'), 'SKILL.md'), content: skillFile(sk) });
  if (!isolated) {
    if (subagents.length || skills.length) plan.notes.push('Library sub-agents/skills are written into ' + gdir + ' and removed again when you untick them.');
    plan.manifest = path.join(sdir, 'written.json'); // lets a later run remove what this block wrote
  }
  // In an isolated workspace the project's own skills/agents would not be found, so copy them in.
  if (isolated) {
    for (const sk of detected.skills) {
      if (sk.scope !== 'project' || offSkills.has(sk.name) || skills.some((s) => slug(s.name, '') === sk.name)) continue;
      for (const f of listFiles(sk.dir)) plan.files.push({ path: path.join(gdir, 'skills', path.basename(sk.dir), path.relative(sk.dir, f)), copyFrom: f });
    }
    for (const a of detected.subagents) {
      if (a.scope !== 'project' || offAgents.has(a.name) || subagents.some((s) => slug(s.name, '') === a.name)) continue;
      plan.files.push({ path: path.join(gdir, 'agents', path.basename(a.file)), copyFrom: a.file });
    }
  }

  // Context: GEMINI.md in an isolated workspace; prepended to the prompt otherwise
  // (we never overwrite a real project's GEMINI.md).
  let stdin = String(prompt);
  const ctx = String(cfg.contextMd || '').trim();
  if (isolated) {
    if (ctx) plan.files.push({ path: path.join(cwd, 'GEMINI.md'), content: ctx + '\n' });
    else plan.wipe.push(path.join(cwd, 'GEMINI.md'));
  } else if (ctx) {
    stdin = '<context>\n' + ctx + '\n</context>\n\n' + stdin;
  }
  plan.stdin = stdin;

  // Block-level settings become the workspace settings file (.gemini/settings.json)
  // of the block's private folder. (A per-process "system settings" file is not an
  // option: Gemini CLI ignores one unless it is administrator-owned.)
  let gen = {};
  const projectMcp = isolated ? detected.mcpServers.filter((m) => m.scope === 'project' && m.config && !offMcp.has(m.name)) : [];
  if (mcps.length || projectMcp.length) {
    gen.mcpServers = {};
    for (const m of projectMcp) gen.mcpServers[m.name] = m.config;
    for (const m of mcps) {
      let conf = m.config;
      if (typeof conf === 'string') {
        try { conf = JSON.parse(conf || '{}'); } catch (e) { throw new Error(`MCP server "${m.name}": config is not valid JSON (${e.message})`); }
      }
      gen.mcpServers[slug(m.name, 'server')] = conf || {};
    }
  }
  if (cfg.maxSessionTurns) gen.model = { maxSessionTurns: Number(cfg.maxSessionTurns) };
  if (isolated && include.length) gen.context = { loadMemoryFromIncludeDirectories: true };
  if (String(cfg.settingsJson || '').trim()) {
    let extra;
    try { extra = JSON.parse(cfg.settingsJson); } catch (e) { throw new Error('Advanced settings.json is not valid JSON: ' + e.message); }
    gen = deepMerge(gen, extra);
  }
  if (Object.keys(gen).length) {
    if (!isolated) {
      throw new Error('MCP servers, max turns and settings.json overrides set on a block need the "Isolated" workspace (attach your project through the workflow\'s project directory or "Extra directories"). In "Project directory" mode Gemini CLI uses that project\'s own .gemini/settings.json, which this app does not modify.');
    }
    plan.files.push({ path: path.join(gdir, 'settings.json'), content: JSON.stringify(gen, null, 2) + '\n' });
  } else if (isolated) plan.wipe.push(path.join(gdir, 'settings.json'));

  if (String(cfg.systemPrompt || '').trim()) {
    const file = path.join(sdir, 'system.md');
    plan.files.push({ path: file, content: cfg.systemPrompt });
    plan.env.GEMINI_SYSTEM_MD = file;
  }

  // Flags (docs: cli/cli-reference).
  const model = String(cfg.model || settings.defaultModel || '').trim();
  if (model) plan.args.push('--model', model);
  const approval = cfg.approvalMode || 'auto_edit';
  if (approval !== 'default') plan.args.push('--approval-mode', approval);
  for (const d of include) plan.args.push('--include-directories', d);
  const allow = list(cfg.allowTools);
  const deny = list(cfg.denyTools);
  if (skills.length && !allow.includes('activate_skill')) allow.push('activate_skill');
  // Detected skills / sub-agents the user switched off are blocked by name.
  const rules = [];
  const known = (items, set) => items.filter((it) => set.has(it.name)).map((it) => it.name);
  const skillsOff = known(detected.skills, offSkills);
  const agentsOff = known(detected.subagents, offAgents);
  if (skillsOff.length) rules.push({ tool: 'activate_skill', argsPattern: `"name":\\s*"(${skillsOff.map(reEscape).join('|')})"` });
  if (agentsOff.length) rules.push({ tool: 'invoke_agent', argsPattern: `"agent_name":\\s*"(${agentsOff.map(reEscape).join('|')})"` });
  if (allow.length || deny.length || rules.length) {
    const file = path.join(sdir, 'policy.generated.toml');
    plan.files.push({ path: file, content: policyFile(allow, deny, rules) });
    plan.args.push('--policy', file);
  }
  const mcpOff = known(detected.mcpServers, offMcp);
  if (cfg.onlySelectedMcp || mcpOff.length) {
    const names = new Set(mcps.map((m) => slug(m.name, 'server')));
    if (!cfg.onlySelectedMcp) for (const m of detected.mcpServers) if (!offMcp.has(m.name)) names.add(m.name);
    for (const n of names.size ? names : ['__none__']) plan.args.push('--allowed-mcp-server-names', n);
  }
  const extOff = known(detected.extensions, offExt);
  if (extOff.length) {
    const on = detected.extensions.filter((e) => !offExt.has(e.name)).map((e) => e.name);
    for (const e of on.length ? on : ['none']) plan.args.push('--extensions', e);
  } else for (const e of list(cfg.extensions)) plan.args.push('--extensions', e);
  if (cfg.sandbox) plan.args.push('--sandbox');
  if (cfg.session === 'resume' && opts.sessionId) plan.args.push('--resume', opts.sessionId);
  plan.args.push(...lines(cfg.extraArgs));

  // Environment: app-level secrets, then block env, then what we generate.
  const appEnv = settings.env || {};
  const nodeEnv = envLines(cfg.env);
  plan.env = { ...appEnv, ...nodeEnv, GEMINI_CLI_TRUST_WORKSPACE: 'true', ...plan.env };
  for (const k of Object.keys(plan.env)) plan.envDisplay[k] = k in appEnv && !(k in nodeEnv) ? store.MASK : plan.env[k];

  plan.display = 'gemini ' + plan.args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ') + '   # prompt is piped on stdin';
  return plan;
}

// Brings the block's folder in line with the plan. Several runs of the same
// workflow may do this at the same moment, so it only removes files that are no
// longer wanted and only rewrites files whose content changed.
function materialize(plan) {
  const keep = new Set(plan.files.map((f) => path.resolve(f.path)));
  // Project-directory mode: remove library files this block wrote earlier but no longer wants.
  if (plan.manifest || plan.cleanup) {
    const prev = store.readJson(plan.manifest || plan.cleanup, []);
    for (const p of Array.isArray(prev) ? prev : []) if (!keep.has(path.resolve(p))) { try { fs.unlinkSync(p); } catch {} try { fs.rmdirSync(path.dirname(p)); } catch {} }
  }
  const prune = (p) => {
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) prune(path.join(p, name));
      try { if (!fs.readdirSync(p).length) fs.rmdirSync(p); } catch {}
    } else if (!keep.has(path.resolve(p))) {
      try { fs.unlinkSync(p); } catch {}
    }
  };
  for (const p of plan.wipe) prune(p);
  fs.mkdirSync(plan.cwd, { recursive: true });
  for (const f of plan.files) {
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    if (f.copyFrom) { try { fs.copyFileSync(f.copyFrom, f.path); } catch {} continue; }
    let current = null;
    try { current = fs.readFileSync(f.path, 'utf8'); } catch {}
    if (current === f.content) continue;
    fs.writeFileSync(f.path, f.content);
  }
  if (plan.manifest) {
    const gdir = path.join(plan.cwd, '.gemini');
    store.writeJson(plan.manifest, plan.files.map((f) => f.path).filter((p) => env.inside(p, gdir)));
  }
}

// ---------- session memory ("resume" blocks) ----------
function sessionFile(workflowId, nodeId) {
  return path.join(stateDir(workflowId, nodeId), 'session.json');
}
function getSession(workflowId, nodeId) {
  const s = store.readJson(sessionFile(workflowId, nodeId), null);
  return s && s.sessionId ? s.sessionId : null;
}
function setSession(workflowId, nodeId, sessionId) {
  store.writeJson(sessionFile(workflowId, nodeId), { sessionId, updatedAt: new Date().toISOString() });
}
function clearSession(workflowId, nodeId) {
  try { fs.unlinkSync(sessionFile(workflowId, nodeId)); } catch {}
}

// ---------- running ----------
const EXIT_HINTS = {
  41: 'Gemini CLI is not authenticated. Add GEMINI_API_KEY (or Vertex AI variables) in Settings, or sign in with a company Code Assist account by running `gemini` in a terminal. Personal Google accounts no longer work.',
  42: 'Gemini CLI rejected the input (invalid prompt or arguments).',
  52: 'Gemini CLI configuration error — check the generated settings in "Preview command".',
  53: 'Turn limit exceeded (model.maxSessionTurns).',
};

/**
 * Runs `gemini --output-format stream-json` with the prompt on stdin and
 * translates the JSONL events (init, message, tool_use, tool_result, error, result).
 */
function runGemini(loc, plan, { onEvent = () => {}, signal, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnGemini(loc, plan.args, { cwd: plan.cwd, env: { ...process.env, ...plan.env } });
    } catch (e) {
      return reject(e);
    }
    const res = { output: '', sessionId: null, model: null, stats: null, warnings: [] };
    let buf = '';
    let stderr = '';
    let result = null;
    let lastError = '';
    let settled = false;
    let abortReason = null;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      err ? reject(err) : resolve(res);
    };
    const onAbort = () => { abortReason = 'Cancelled'; killTree(child); };
    const timer = timeoutMs > 0 ? setTimeout(() => { abortReason = `Timed out after ${Math.round(timeoutMs / 1000)}s`; killTree(child); }, timeoutMs) : null;
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort);
    }

    const handleLine = (line) => {
      if (!line.trim()) return;
      let ev;
      try { ev = JSON.parse(line); } catch { return onEvent({ kind: 'log', level: 'info', text: stripAnsi(line) }); }
      switch (ev.type) {
        case 'init':
          res.sessionId = ev.session_id || null;
          res.model = ev.model || null;
          onEvent({ kind: 'init', sessionId: res.sessionId, model: res.model });
          break;
        case 'message':
          if (ev.role === 'assistant' && typeof ev.content === 'string') {
            res.output += ev.content;
            onEvent({ kind: 'chunk', text: ev.content });
          }
          break;
        case 'tool_use':
          onEvent({ kind: 'tool_use', id: ev.tool_id, name: ev.tool_name, parameters: ev.parameters });
          break;
        case 'tool_result':
          onEvent({ kind: 'tool_result', id: ev.tool_id, status: ev.status, output: typeof ev.output === 'string' ? ev.output.slice(0, 4000) : ev.output, error: ev.error });
          break;
        case 'error':
          lastError = ev.message || lastError;
          res.warnings.push(ev.message);
          onEvent({ kind: 'log', level: ev.severity === 'error' ? 'error' : 'warn', text: String(ev.message) });
          break;
        case 'result':
          result = ev;
          res.stats = ev.stats || null;
          break;
        default:
          break;
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { handleLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      const t = stripAnsi(d);
      stderr = (stderr + t).slice(-6000);
      onEvent({ kind: 'log', level: 'stderr', text: t.trimEnd() });
    });
    child.on('error', (e) => finish(new Error('Could not start Gemini CLI: ' + e.message)));
    child.on('close', (code) => {
      if (buf) handleLine(buf);
      if (abortReason) {
        const e = new Error(abortReason);
        e.cancelled = abortReason === 'Cancelled';
        return finish(e);
      }
      const failed = code !== 0 || (result && result.status === 'error');
      if (!failed) return finish();
      const detail = (result && result.error && result.error.message) || lastError || stderr.trim().split('\n').slice(-6).join('\n') || 'no error output';
      const hint = EXIT_HINTS[code] ? '\n' + EXIT_HINTS[code] : '';
      const e = new Error(`Gemini CLI exited with code ${code}: ${detail}${hint}`);
      e.exitCode = code;
      finish(e);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(plan.stdin);
  });
}

// Stand-in used when Gemini CLI is missing or unauthenticated, so the wiring of
// a workflow can still be exercised. It never calls a model.
function runMock(node, plan, { onEvent = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = plan.stdin.trim();
    const text =
      `[MOCK OUTPUT — no model was called]\n` +
      `Block "${node.name}" would send this ${p.length}-character prompt to Gemini CLI:\n\n` +
      p.slice(0, 600) + (p.length > 600 ? '\n…' : '') + '\n';
    const parts = text.match(/[\s\S]{1,90}/g) || [text];
    const delay = 60 + Math.floor(Math.random() * 120);
    let i = 0;
    let out = '';
    onEvent({ kind: 'init', sessionId: null, model: 'mock' });
    const t = setInterval(() => {
      if (signal && signal.aborted) {
        clearInterval(t);
        const e = new Error('Cancelled');
        e.cancelled = true;
        return reject(e);
      }
      if (i >= parts.length) {
        clearInterval(t);
        return resolve({ output: out, sessionId: null, model: 'mock', stats: null, warnings: [] });
      }
      out += parts[i];
      onEvent({ kind: 'chunk', text: parts[i++] });
    }, delay);
  });
}

module.exports = {
  lines, list, envLines, slug, stripAnsi,
  locateGemini, status,
  buildInvocation, materialize, stateDir, projectDirOf, policyFile,
  getSession, setSession, clearSession,
  runGemini, runMock,
};
