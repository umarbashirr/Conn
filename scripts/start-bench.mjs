/* How long Conn takes to start, on a hidden screen, and what it costs once it
   is up. To see it as a cheap computer does, keep it to two slow cores:
     taskset -c 20,21 node scripts/start-bench.mjs [starts, 3] [--root <checkout>[,<checkout>]]
   Two checkouts take turns, which is the way to compare them. The first start,
   which makes the profile, is not counted. Times are from the start of the
   process: `painted` is the shell's first frame, `usable` the first click it
   takes. `page` is the time its page was busy until then. */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--root');
const roots = (at >= 0 ? args.splice(at, 2)[1] : HERE).split(',').map((r) => path.resolve(r));
const STARTS = Number(args[0]) || 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-start-'));
  const home = path.join(dir, 'home');
  const project = path.join(dir, 'shop');
  fs.mkdirSync(path.join(home, '.conn'), { recursive: true });
  fs.cpSync(path.join(HERE, '.claude/skills/verify/fixtures/shop'), project, { recursive: true });
  for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-qm', 'start']]) execFileSync('git', ['-c', 'user.name=b', '-c', 'user.email=b@conn.invalid', ...a], { cwd: project });
  fs.writeFileSync(path.join(home, '.zshrc'), '');
  fs.writeFileSync(path.join(home, '.conn/open-projects.json'), JSON.stringify([project]));
  fs.writeFileSync(path.join(home, '.conn/settings.json'), JSON.stringify({ onboarding: { done: true, step: 0, version: 1 }, tours: { off: true } }));
  return { dir, home, project, data: path.join(dir, 'data') };
}

// Everything the app started: itself, what has its home folder, and their
// children. Itself by number, because Electron writes over its environment.
function ours(home, pid) {
  const all = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid);
  const mine = new Set(all.filter((p) => read(`/proc/${p}/environ`).includes(`HOME=${home}`)).concat(String(pid)));
  const parent = new Map(all.map((p) => [p, read(`/proc/${p}/stat`).split(') ').pop().split(' ')[1]]));
  const under = (p) => mine.has(p) || (parent.has(p) && under(parent.get(p)));
  return all.filter(under);
}
const memory = (home, pid) => Math.round(ours(home, pid).reduce((n, p) => n + Number(/^Pss:\s+(\d+)/m.exec(read(`/proc/${p}/smaps_rollup`))?.[1] ?? 0), 0) / 1024);

async function start(root, p, settle) {
  fs.rmSync(path.join(p.data, 'DevToolsActivePort'), { force: true });
  const env = { ...process.env, HOME: p.home, CONN_CWD: p.project, XDG_SESSION_TYPE: 'x11' };
  for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC|ELECTRON_RUN_AS_NODE$|WAYLAND_DISPLAY$|XDG_CONFIG_HOME$)/.test(k)) delete env[k];
  const electron = createRequire(path.join(root, 'package.json'))('electron');
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x1000x24'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  env.DISPLAY = `:${await new Promise((r) => xvfb.stdio[3].once('data', (d) => r(String(d).trim())))}`;
  const from = Date.now();
  const child = spawn(electron, [root, '--remote-debugging-port=0', `--user-data-dir=${p.data}`, '--no-sandbox'], { env, detached: true, stdio: 'ignore' });
  child.unref();
  try {
    const till = Date.now() + 25000;
    const wait = async (fn) => { while (Date.now() < till) { const got = await fn().catch(() => null); if (got) return got; await sleep(20); } throw new Error('it did not come up in 25 s'); };
    const port = await wait(async () => read(path.join(p.data, 'DevToolsActivePort')).split('\n')[0]);
    const url = await wait(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => /index\.html/.test(t.url))?.webSocketDebuggerUrl);
    const ws = new WebSocket(url);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let n = 0;
    const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); waiting.delete(d.id); };
    const send = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    await send('Performance.enable');
    const usable = await wait(async () => {
      const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const m = performance.getEntriesByName('conn:app-painted')[0];
        const box = document.querySelector('#composer [contenteditable=true]')?.getBoundingClientRect();
        if (!m || !box?.width) return null;
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit?.closest('#composer') ? { painted: performance.timeOrigin + m.startTime, usable: Date.now() } : null; })()` });
      return result?.value;
    });
    const { metrics } = await send('Performance.getMetrics');
    const out = { painted: Math.round(usable.painted - from), usable: usable.usable - from, page: Math.round(1000 * metrics.find((m) => m.name === 'TaskDuration').value) };
    await sleep(settle);
    out.memory = memory(p.home, child.pid);
    return out;
  } finally {
    // Its group as well: the drawing process hides its home folder from us.
    const end = (sig) => { for (const pid of [-child.pid, ...ours(p.home, child.pid)]) { try { process.kill(Number(pid), sig); } catch {} } };
    end('SIGTERM');
    await sleep(700);
    end('SIGKILL');
    xvfb.kill();
  }
}

const runs = roots.map((root) => ({ root, p: profile(), got: [] }));
let errors = 0;
let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
try {
  for (const r of runs) await start(r.root, r.p, 4000).catch(() => { errors += 1; });
  for (let i = 0; i < STARTS; i += 1) for (const r of runs) if (!stopped) await start(r.root, r.p, 1500).then((g) => { r.got.push(g); console.log(path.basename(r.root), JSON.stringify(g)); }, (e) => { errors += 1; console.log(e.message); });
  const mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
  console.table(runs.map((r) => ({ root: path.basename(r.root), ...Object.fromEntries(Object.keys(r.got[0] || {}).map((k) => { const l = r.got.map((g) => g[k]); return [k, `${mid(l)} (${l[0]}-${l.at(-1)})`]; })) })));
  console.log(`${STARTS} starts each, ${errors} errors, times in ms, memory in MB`);
} finally {
  for (const r of runs) fs.rmSync(r.p.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
