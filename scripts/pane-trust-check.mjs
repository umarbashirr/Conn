/* Pages that try to steal from Conn's browser pane, in a real Electron: ones
   that forge the helper the browser tools use, before or after it, at the top
   and in a frame from another site; an agent script lying in wait for a vault
   fill; clipboard reads, windows nobody clicked for, and requests to this
   machine. Each refusal has the same thing working beside it. Hidden, on a throwaway HOME, localhost only. */
// Run for a change to 'src/main/browser.js', 'src/main/page-script.js' or 'src/main/pane-session.js' (check.mjs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = path.join(ROOT, 'scripts/fixtures/pane-trust-main.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-trust-'));
const env = { ...process.env, HOME: home, TMPDIR: home, XDG_SESSION_TYPE: 'x11' };
delete env.WAYLAND_DISPLAY;
delete env.ELECTRON_RUN_AS_NODE;
const electron = createRequire(path.join(ROOT, 'package.json'))('electron');
const child = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x900x24', electron, '--no-sandbox', `--user-data-dir=${path.join(home, 'data')}`,
  '--host-resolver-rules=MAP *.test 127.0.0.1, MAP *.inside.example 127.0.0.1',
  // A service worker needs a secure page.
  '--unsafely-treat-insecure-origin-as-secure=http://evil.example', MAIN], { env, detached: true, stdio: ['ignore', 'inherit', 'pipe'] });
let said = '';
child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
const end = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
const late = setTimeout(() => { console.log('FAIL ran out of time'); end(); }, 150_000);
const code = await new Promise((done) => { child.on('exit', done); child.on('error', (e) => { said = String(e); done(1); }); });
clearTimeout(late);
end();
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (code !== 0) console.error(said);
process.exit(code === 0 ? 0 : 1);
