/* Only Conn's own page may ask main for anything: not a frame in it, not
   another window, not the same window on another page. In real, hidden
   Electron windows, on a throwaway HOME. */
// Run for a change to 'src/main/ipc-guard.js', 'src/main/vault.js' or 'src/main/index.js' (check.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

// Every handler index.js registers goes through the guard, and the window that
// holds Conn's own API is sandboxed.
const main = fs.readFileSync(path.join(ROOT, 'src/main/index.js'), 'utf8');
check('index.js registers nothing past the guard', /const ipcMain = guardIpc\(anyIpc,/.test(main) && main.match(/\banyIpc\b/g).length === 2);
check('no window in index.js is unsandboxed', !/sandbox: false/.test(main));

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-guard-'));
const env = { ...process.env, HOME: home, TMPDIR: home, XDG_SESSION_TYPE: 'x11' };
delete env.WAYLAND_DISPLAY;
delete env.ELECTRON_RUN_AS_NODE;
const electron = createRequire(path.join(ROOT, 'package.json'))('electron');
const r = spawnSync('xvfb-run', ['-a', electron, '--no-sandbox', `--user-data-dir=${path.join(home, 'data')}`, path.join(ROOT, 'scripts/fixtures/ipc-guard-main.js')],
  { env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' });
process.stdout.write(r.stdout || '');
if (r.status !== 0) console.error((r.stderr || String(r.error)).slice(-2000));
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed || r.status !== 0 ? 1 : 0);
