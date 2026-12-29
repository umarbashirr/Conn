/* How quick the chat feels, measured in the real window on a hidden screen:
   the time from a key press to the letter on screen, and how many frames a
   second it draws while a reply streams in and while it scrolls. Hidden runs
   draw in software, so compare two builds on one machine rather than reading
   the numbers alone; `page busy` leaves the drawing out, so it compares best.
   To see it as a cheap computer does, put "taskset -c <two slow cores>" in
   front. Takes about a minute. --profile writes <folder>/<step>.cpuprofile.
   Run: node scripts/chat-speed-bench.mjs [turns, 12] [--root <checkout>] [--profile <folder>] */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boot, stop } from '../.claude/skills/verify/drive.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root = at >= 0 ? path.resolve(args.splice(at, 2)[1]) : HERE;
const pr = args.indexOf('--profile');
const PROFILES = pr >= 0 ? path.resolve(args.splice(pr, 2)[1]) : '';
const TURNS = Number(args[0]) || 12;
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(port, pick) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(list.find(pick).webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    const w = waiting.get(d.id);
    if (!w) return;
    waiting.delete(d.id);
    if (d.error) w.no(new Error(d.error.message)); else w.ok(d.result);
  };
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); ws.send(J({ id: n, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, run };
}

// Share of the machine in use, so a busy moment is waited out and one that was not is said.
const cpu = () => { const v = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number); return { idle: v[3] + v[4], all: v.reduce((a, b) => a + b, 0) }; };
const used = (a, b) => Math.round(100 * (1 - (b.idle - a.idle) / (b.all - a.all)));
const quiet = async () => { for (let i = 0; i < 12; i++) { const a = cpu(); await sleep(400); if (used(a, cpu()) < 55) return; } };
const part = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : null; };

const s = await boot({ root });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await stop(s); process.exit(1); });
try {
  const page = await connect(s.cdp, (t) => t.type === 'page' && /index\.html/.test(t.url));
  const main = await connect(s.inspect, (t) => t.type === 'node');
  const emit = (list) => main.run(`(async () => { for (const x of ${J(list)}) globalThis.__agent.emit('message', x); })()`);
  const A = (content) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content } });
  const R = (id, text) => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
  const RESULT = { type: 'result', subtype: 'success', duration_ms: 1200 };
  const key = async (k, code, text) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, windowsVirtualKeyCode: k === 'Enter' ? 13 : k === 'Backspace' ? 8 : k.toUpperCase().charCodeAt(0) });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code });
  };
  const send = async (text) => { await page.run('window.connChat.focusComposer()'); await sleep(30); await page.send('Input.insertText', { text }); await sleep(30); await key('Enter', 'Enter', '\r'); };
  const code = (i) => `\`\`\`js\n${Array.from({ length: 22 }, (_, k) => `export function step${i}_${k}(cart, code) { return cart.items.filter((it) => it.id !== code).length + ${k}; }`).join('\n')}\n\`\`\``;
  const reply = (i) => `The coupon now applies once. Here is what changed in **turn ${i}**:\n\n- \`src/cart.js\` reads the code before the total\n- the button waits for the reply\n\n| Case | Before | After |\n|---|---|---|\n| One code | $36 | $36 |\n| Two codes | $32 | $36 |\n\n${code(i)}\n\n${'The total is worked out after the code is checked, so the order of clicks no longer matters. '.repeat(4)}`;

  for (let i = 1; i <= TURNS; i++) {
    await send(`Fix number ${i}: the coupon applies twice when I click fast`);
    if (i === 1) {
      for (let k = 0; k < 60 && !(await main.run('!!globalThis.__agent')); k++) await sleep(100);
      await emit([{ type: 'system', subtype: 'init', session_id: '7a7a7a7a-0000-4000-8000-000000000001', model: 'claude-haiku-4-5' }]);
    }
    const file = `${s.project}/index.html`;
    const calls = Array.from({ length: 6 }, (_, k) => {
      const [name, input] = [['Bash', { command: `npm test -- case${k}` }], ['Read', { file_path: file }], ['Edit', { file_path: file, old_string: 'a\nb\nc', new_string: 'a\nB\nc\nd' }]][k % 3];
      return [A([{ type: 'tool_use', id: `t${i}_${k}`, name, input }]), R(`t${i}_${k}`, 'ok 1 passes\n'.repeat(60))];
    }).flat();
    await emit([A([{ type: 'text', text: 'Looking at the cart first.' }]), ...calls, A([{ type: 'text', text: reply(i) }]), RESULT]);
    await page.run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }

  await page.run(`(() => {
    const B = window.__bench = { frames: 0, keys: [], long: [] };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => B.long.push(e.duration))).observe({ entryTypes: ['longtask'] });
    addEventListener('keydown', (e) => { const t0 = e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => B.keys.push(performance.now() - t0); c.port2.postMessage(0); }); }, true);
    B.go = () => { Object.assign(B, { frames: 0, keys: [], long: [], on: true, t0: performance.now() }); const f = () => { B.frames++; if (B.on) requestAnimationFrame(f); }; requestAnimationFrame(f); };
    B.end = () => { B.on = false; return { fps: B.frames / (performance.now() - B.t0) * 1000, keys: B.keys, long: B.long }; };
  })()`);
  const typing = async () => { await page.run('window.connChat.focusComposer()'); for (let i = 0; i < 40; i++) { const c = 'the quick brown fox '[i % 20]; await key(c, c === ' ' ? 'Space' : `Key${c.toUpperCase()}`, c); await sleep(45); } };
  const clear = async () => { for (let i = 0; i < 45; i++) await key('Backspace', 'Backspace'); };
  const stream = (ms) => main.run(`(async () => { const e = (event) => globalThis.__agent.emit('message', { type: 'stream_event', event }); e({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); const T = ${J(reply(999))}; const end = Date.now() + ${ms}; for (let i = 0; Date.now() < end; i = (i + 12) % T.length) { e({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: T.slice(i, i + 12) } }); await new Promise((r) => setTimeout(r, 16)); } e({ type: 'content_block_stop', index: 0 }); })()`);
  const wheel = async () => {
    const box = await page.run(`(() => { const r = document.querySelector('[role=log]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (let i = 0; i < 60; i++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...box, deltaX: 0, deltaY: i < 30 ? -300 : 300 }); await sleep(16); }
  };
  const rows = [];
  await page.send('Performance.enable');
  if (PROFILES) { fs.mkdirSync(PROFILES, { recursive: true }); await page.send('Profiler.enable'); }
  const spent = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const measure = async (step, act) => {
    await quiet();
    const before = cpu();
    await page.run('__bench.go()');
    if (PROFILES) await page.send('Profiler.start');
    const from = await spent();
    await act();
    await sleep(60);
    const to = await spent();
    if (PROFILES) fs.writeFileSync(path.join(PROFILES, `${step.replaceAll(' ', '-')}.cpuprofile`), J((await page.send('Profiler.stop')).profile));
    const r = await page.run('__bench.end()');
    const share = (name) => Math.round(100 * (to[name] - from[name]) / (to.Timestamp - from.Timestamp));
    rows.push({ step, 'frames a second': Math.round(r.fps), 'key to screen ms': part(r.keys, 0.5), 'worst 5% ms': part(r.keys, 0.95), 'long stalls': r.long.length, 'longest ms': Math.round(Math.max(0, ...r.long)), 'page busy %': share('TaskDuration'), 'script %': share('ScriptDuration'), 'style %': share('RecalcStyleDuration') + share('LayoutDuration'), 'machine busy %': used(before, cpu()) });
  };
  await measure('typing', typing); await clear();
  await send('Now write a long explanation');
  await measure('streaming', () => stream(3000));
  await measure('typing while streaming', () => Promise.all([stream(2500), typing()])); await clear();
  await emit([RESULT]);
  await measure('scrolling', wheel);
  console.log(`${TURNS} turns, ${root}, ${Math.round((await spent()).JSHeapUsedSize / 1e6)} MB of page memory`);
  console.table(rows);
} finally {
  await stop(s);
}
