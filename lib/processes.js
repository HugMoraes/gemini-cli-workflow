'use strict';
// Starts and stops child processes together with everything they start themselves.
// Windows: taskkill walks the process tree. Linux and macOS: every child leads its own
// process group, so one signal reaches a shell and the commands it is running.
const { spawn, spawnSync } = require('child_process');

const IS_WIN = process.platform === 'win32';
const KILL_AFTER_MS = 3000; // time to exit by itself before it is killed
const live = new Set(); // children whose output streams are still open

/** Like child_process.spawn, for a child that killTree() can stop completely. */
function spawnTree(file, args, opts) {
  const child = spawn(file, args, { ...opts, windowsHide: true, detached: !IS_WIN });
  live.add(child);
  child.on('close', () => live.delete(child));
  child.on('error', () => { if (!child.pid) live.delete(child); });
  return child;
}

function signalTree(child, signal) {
  if (!child.pid) return;
  if (IS_WIN) {
    if (child.exitCode !== null) return; // the id may belong to another process by now
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {}
    return;
  }
  try { process.kill(-child.pid, signal); } catch {} // negative id: the whole group
}

function killTree(child) {
  if (!child || !live.has(child)) return;
  signalTree(child, 'SIGTERM');
  if (!IS_WIN) setTimeout(() => { if (live.has(child)) signalTree(child, 'SIGKILL'); }, KILL_AFTER_MS).unref();
}

// A child in its own group no longer receives the terminal's Ctrl+C, so stop what is
// still running when this process exits.
process.on('exit', () => { for (const child of live) signalTree(child, 'SIGTERM'); });

/** Calls `handler(exitCode)` when the process is asked to stop. Without one, it exits. */
function onStopSignal(handler = (code) => process.exit(code)) {
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(signal, () => handler(code));
}

module.exports = { spawnTree, killTree, onStopSignal };
