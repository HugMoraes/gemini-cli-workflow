#!/usr/bin/env node
'use strict';
// Trigger a saved workflow from a terminal, script or scheduler. Runs in-process;
// the studio server does not need to be running.
//
//   node cli.js list
//   node cli.js run "<workflow name or id>" --input "text" [--var key=value] [--engine mock|gemini] [--json]
//   type notes.txt | node cli.js run my-workflow
const fs = require('fs');
const store = require('./lib/store');
const engine = require('./lib/engine');
const { seed } = require('./lib/seed');
const { onStopSignal } = require('./lib/processes');

function usage(code) {
  console.error(
    'Usage:\n' +
    '  node cli.js list\n' +
    '  node cli.js run <name|id> [--input <text>] [--input-file <path>] [--var k=v]... [--engine auto|gemini|mock] [--json] [--quiet]\n' +
    '  (input is read from stdin when it is piped and --input is not given)'
  );
  process.exit(code);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  store.ensureDirs();
  seed();
  if (cmd === 'list') {
    for (const w of store.listWorkflows()) console.log(`${w.id}\t${w.name}\t(${w.nodes} blocks)`);
    return;
  }
  if (cmd !== 'run' || !rest.length) usage(cmd ? 2 : 0);

  const opts = { vars: {} };
  let target = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--input') opts.input = rest[++i];
    else if (a === '--input-file') opts.input = fs.readFileSync(rest[++i], 'utf8');
    else if (a === '--engine') opts.engine = rest[++i];
    else if (a === '--json') opts.json = true;
    else if (a === '--quiet') opts.quiet = true;
    else if (a === '--var') {
      const kv = String(rest[++i] || '');
      const j = kv.indexOf('=');
      if (j < 1) usage(2);
      opts.vars[kv.slice(0, j)] = kv.slice(j + 1);
    } else if (!target) target = a;
    else usage(2);
  }
  if (opts.input === undefined && !process.stdin.isTTY) opts.input = fs.readFileSync(0, 'utf8');

  const wf = store.getWorkflow(target);
  if (!wf) { console.error(`Workflow not found: ${target}`); process.exit(2); }

  const run = engine.startRun(wf, { ...opts, trigger: 'cli' });
  onStopSignal(() => run.cancel());
  if (!opts.quiet) {
    console.error(`▶ ${wf.name}  [run ${run.state.id}, engine: ${run.state.engine}]`);
    run.on('event', (e) => {
      if (e.type === 'node' && e.patch.status && e.patch.status !== 'queued') {
        const n = run.state.nodes[e.nodeId];
        console.error(`  ${e.patch.status.padEnd(9)} ${n.name}${e.patch.error ? ' — ' + e.patch.error.split('\n')[0] : ''}`);
      }
    });
  }
  const s = await run.done;
  if (opts.json) console.log(JSON.stringify({ runId: s.id, status: s.status, engine: s.engine, result: s.result, outputs: s.outputs, error: s.error }, null, 2));
  else {
    if (s.result) console.log(s.result);
    if (s.error) console.error('\n' + s.error);
  }
  process.exit(s.status === 'done' ? 0 : 1);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
