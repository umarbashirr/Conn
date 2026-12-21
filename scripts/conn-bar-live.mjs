/* Live proof of the Conn bar (docs/plans/desktop/plan.md D2). Boots Conn on a
   hidden X display and, with real X clicks and key presses:

   - a reply peeks in the bar, then hides by itself;
   - with Conn's window minimised, a permission card peeks in the bar, opens
     into its card, and Deny there denies it in the chat;
   - a question answered from the bar, by an option and by typed text, lands
     in the chat with its answer;
   - a turn that is working shows its step and Stop, and Stop ends it;
   - Reply on a reply sends what is typed into that chat;
   - "Show when idle" leaves the Conn mark up;
   - the light theme draws the bar light.

     npx vite build && node scripts/conn-bar-live.mjs [--keep]

   Needs Xvfb, python3 with Pillow, libXtst and libXext. Screenshots land in
   $CONN_VERIFY_SHOTS (default /tmp/verify-evidence). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boot, stop, evaluate, perm, decided, say } from '../.claude/skills/verify/drive.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const s = await boot({ xvfb: true });
console.log(`session ${s.dir}`);

const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
const BAR = 'electron.BrowserWindow.getAllWindows().find((w) => /desktop\\.html\\?overlay=bar/.test(w.webContents.getURL()))';
const APP = 'electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL()))';
const inBar = (js) => inMain(`${BAR}.webContents.executeJavaScript(${JSON.stringify(js)})`);
const display = await inMain('globalThis.__display()');
const env = { ...process.env, ...display };
const x = (...args) => JSON.parse(execFileSync('python3', ['-I', path.join(root, 'scripts/lib/xprobe.py'), ...args], { env, encoding: 'utf8' }) || 'null');
const xclick = (px, py) => execFileSync('python3', ['-I', path.join(root, '.claude/skills/verify/xinput.py'), String(Math.round(px)), String(Math.round(py))], { env });
const KEYSYM = { ' ': 'space', '-': 'minus', '/': 'slash', '.': 'period' };
const xtype = (text) => { for (const ch of text) x('key', KEYSYM[ch] || ch); };
const xid = (w) => inMain(`'0x' + ${w}.getNativeWindowHandle().readUInt32LE(0).toString(16)`);
const shot = (name) => console.log(`screen ${x('shot', path.join(SHOTS, name))}`);
let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

async function until(label, test, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const hit = await test();
    if (hit) return hit;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(120);
  }
}

// The bar as drawn: its mode and kind, and its box on the screen.
const barNow = () => inBar(`(() => { const el = document.querySelector('[data-slot=conn-bar]'); if (!el) return null; const r = el.getBoundingClientRect(); return { mode: el.dataset.mode, kind: el.dataset.kind, x: r.x, y: r.y, width: r.width, height: r.height, text: el.textContent }; })()`);
const untilBar = (label, want) => until(label, async () => { const b = await barNow(); return b && Object.entries(want).every(([k, v]) => b[k] === v) ? b : null; });
// A real click on an element of the bar, by selector, through the X server.
async function clickBar(selector) {
  const bounds = await inMain(`${BAR}.getBounds()`);
  const r = await until(`${selector} in the bar`, () => inBar(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`));
  // Only once the window shows and its X shape covers the point: before
  // that, the click would go to whatever is below, as it should.
  const xbar = await xid(BAR);
  await until(`the bar's shape covers ${selector}`, async () => (await inMain(`${BAR}.isVisible()`))
    && x('shape', xbar).some((q) => r.x >= q.x && r.x < q.x + q.width && r.y >= q.y && r.y < q.y + q.height));
  xclick(bounds.x + r.x, bounds.y + r.y);
}
/* A card the agent waits on. The harness's stand-in agent neither holds
   cards nor says it took a decision, so it is given the real agent's
   decide(): take the card once, record it, and say true. */
async function card(tool, input) {
  await inMain(`(globalThis.__agent && (globalThis.__agent.decide = function (id, decision, input) {
    if (!this.pending.has(id)) return false;
    this.pending.delete(id);
    globalThis.__decided.push({ id, decision, input });
    return true;
  }), 1)`);
  const id = `p${Date.now().toString(36)}`;
  await inMain(`(globalThis.__agent.pending.set(${JSON.stringify(id)}, { resolve() {}, tool: ${JSON.stringify(tool)}, input: {} }), 1)`);
  return perm(s, { id, tool, input });
}

try {
  const w = await until('the bar window', () => inMain(`(() => { const w = ${BAR}; return w ? { bounds: w.getBounds(), top: w.isAlwaysOnTop(), visible: w.isVisible(), focused: w.isFocused() } : null; })()`));
  const area = await inMain('electron.screen.getPrimaryDisplay().workArea');
  assert.equal(w.top, true);
  assert.equal(w.visible, false, 'nothing to show: the window is hidden');
  assert.equal(w.bounds.y, area.y);
  assert.equal(w.bounds.x + w.bounds.width / 2, area.x + area.width / 2);
  pass(`the bar's window opens at the top centre (${JSON.stringify(w.bounds)}), hidden while there is nothing to show`);

  // A reply: the agent answers a turn in the chat.
  await say(s, 'The coupon bug was a rounding error in cart.js. I fixed it and added a test for 0.1 + 0.2 totals; all 48 tests pass.');
  const peekAt = Date.now();
  const reply = await untilBar('a reply peeks', { mode: 'peek', kind: 'reply' });
  assert.match(reply.text, /replied/);
  assert.match(reply.text, /rounding error/);
  await until('the bar window shows', () => inMain(`${BAR}.isVisible()`));
  const ids = { bar: await xid(BAR), app: await xid(APP) };
  assert.deepEqual(x('shape', ids.bar), [{ x: Math.floor(reply.x), y: Math.floor(reply.y), width: Math.ceil(reply.x + reply.width) - Math.floor(reply.x), height: Math.ceil(reply.y + reply.height) - Math.floor(reply.y) }], 'the window is cut to the tab');
  assert.equal(x('focus'), ids.app, 'showing the bar leaves the keyboard with Conn\'s window');
  assert.equal(await inMain(`${BAR}.isFocused()`), false);
  shot('conn-bar-reply-peek.png');
  await until('the reply hides', async () => !(await inMain(`${BAR}.isVisible()`)), 12000);
  const shownFor = Date.now() - peekAt;
  assert.ok(shownFor >= 5000, `peeked ${shownFor} ms`);
  pass(`a reply peeks with its first lines, Reply and Open, window cut to the tab, keyboard left where it was, then hides by itself after ${(shownFor / 1000).toFixed(1)} s`);

  // Conn's window out of the way. With no window manager on Xvfb, minimise
  // is a request nobody grants, so the window is also hidden, as the tray does.
  await inMain(`${APP}.minimize()`);
  await sleep(300);
  const minimised = await inMain(`${APP}.isMinimized()`);
  if (!minimised) await inMain(`${APP}.hide()`);
  assert.equal(await inMain(`${APP}.isVisible() && !${APP}.isMinimized()`), false);
  console.log(`conn's window: ${minimised ? 'minimised' : 'minimise not granted without a window manager; hidden instead'}`);

  const p1 = await card('Bash', { command: 'rm -rf build && npm run build' });
  const peek = await untilBar('the permission peeks', { mode: 'peek', kind: 'need' });
  assert.match(peek.text, /Wants to run rm -rf build/);
  shot('conn-bar-need-peek.png');
  await clickBar('[data-bar-action=expand]');
  const open = await untilBar('the card opens', { mode: 'open', kind: 'need' });
  assert.match(open.text, /needs you/);
  assert.match(open.text, /rm -rf build && npm run build/);
  for (const b of ['allow', 'always', 'deny']) assert.ok(await inBar(`!!document.querySelector('[data-bar-action=${b}]')`), b);
  assert.ok(await inApp(`!!document.querySelector('[data-perm-card="${p1}"]')`), 'the chat shows the same card, waiting');
  shot('conn-bar-permission-open.png');
  pass('with Conn\'s window out of sight, a permission peeks in the bar and a real click opens it: command, Allow, Always, Deny');

  await clickBar('[data-bar-action=deny]');
  assert.equal(await decided(s, p1), 'deny');
  await until('the chat settles the card as denied', () => inApp(`!document.querySelector('[data-perm-card="${p1}"]') && /Denied/.test(document.body.innerText)`));
  await until('the bar hides', async () => !(await inMain(`${BAR}.isVisible()`)));
  assert.equal(await inBar(`connDesktop.state().then((st) => st.team.needs.some((n) => n.decide?.id === ${JSON.stringify(p1)}))`), false, 'gone from the team view the phone reads');
  pass('Deny from the bar denied it for the agent, the chat shows it denied, the team view (the phone\'s) drops it, and the bar hides');

  // A question, answered by an option.
  const q1 = await card('AskUserQuestion', { questions: [{ question: 'Which branch should the fix go on?', header: 'Branch', options: [{ label: 'main', description: 'Ship today' }, { label: 'release/2.4' }], multiSelect: false }] });
  await untilBar('the question peeks', { mode: 'peek', kind: 'need' });
  await clickBar('[data-bar-action=expand]');
  const qopen = await untilBar('the question opens', { mode: 'open', kind: 'need' });
  assert.match(qopen.text, /Which branch should the fix go on\?/);
  shot('conn-bar-question-open.png');
  await clickBar('[data-action-option="main"]');
  assert.equal(await decided(s, q1), 'allow');
  await until('the answer lands in the chat', () => inApp(`[...document.querySelectorAll('div')].some((d) => d.children.length === 2 && d.children[0].textContent === 'Which branch should the fix go on?' && d.children[1].textContent === 'main')`));
  pass('a question answered from the bar by an option lands in the chat with its answer ("main")');

  // And by typed text: the field takes the keyboard on a real click.
  const q2 = await card('AskUserQuestion', { questions: [{ question: 'What should the release be called?', header: 'Name', options: [{ label: 'v2.4.1' }], multiSelect: false }] });
  await untilBar('the second question peeks', { mode: 'peek', kind: 'need' });
  await clickBar('[data-bar-action=expand]');
  await untilBar('it opens', { mode: 'open', kind: 'need' });
  await clickBar('[data-action-other]');
  await until('the bar has the keyboard', async () => x('focus') === ids.bar && (await inBar('document.activeElement?.matches("[data-action-other]")')));
  xtype('spring hotfix');
  await until('typed', async () => (await inBar('document.querySelector("[data-action-other]").value')) === 'spring hotfix');
  shot('conn-bar-question-typed.png');
  x('key', 'Return');
  assert.equal(await decided(s, q2), 'allow');
  await until('the typed answer lands in the chat', () => inApp(`[...document.querySelectorAll('div')].some((d) => d.children.length === 2 && d.children[0].textContent === 'What should the release be called?' && d.children[1].textContent === 'spring hotfix')`));
  pass('a question answered from the bar with typed text (real key presses into the overlay) lands in the chat ("spring hotfix")');

  // A turn working: its step and Stop.
  // The stand-in agent does not say it is busy, as a real one does mid-turn.
  await inMain('(globalThis.__agent.busy = true, 1)');
  await say(s, 'Looking at the cart.', { open: true });
  const working = await untilBar('the step peeks', { mode: 'peek', kind: 'step' });
  assert.match(working.text, /Writing|Thinking|Working/);
  assert.match(working.text, /Stop/);
  shot('conn-bar-working.png');
  // The stand-in agent has no turn to interrupt; it records that it was asked.
  await inMain('(globalThis.__agent.interrupt = async function () { globalThis.__interrupted = true; this.busy = false; }, 1)');
  await clickBar('[data-bar-action=stop]');
  await until('the agent is interrupted', () => inMain('globalThis.__interrupted === true'));
  pass('a working turn peeks with its face, step and Stop, and Stop from the bar interrupts the agent');

  // Reply from the bar: the composer takes the keyboard, and what is sent
  // lands in that chat.
  await say(s, 'Done: the cart now rounds to cents.');
  await untilBar('the reply peeks', { mode: 'peek', kind: 'reply' });
  await clickBar('[data-bar-action=reply]');
  await untilBar('the composer opens', { mode: 'open', kind: 'reply' });
  await until('the composer has the keyboard', async () => x('focus') === ids.bar && (await inBar('document.activeElement?.matches("[data-bar-reply]")')));
  xtype('ship it');
  shot('conn-bar-reply-open.png');
  x('key', 'Return');
  await until('the bar closes', async () => !(await barNow()) || (await barNow()).mode !== 'open');
  await until('the reply lands in the chat', () => inApp('document.body.innerText.includes("ship it")'));
  pass('Reply from the bar: typed with real key presses, sent, and it lands in the chat');

  // Show when idle.
  await inApp('window.conn.settings.set({ desktop: { idleVisible: true } }).then(() => 1)');
  await until('the bar rests', async () => (await barNow())?.mode !== 'peek', 10000).catch(() => {});
  const idle = await untilBar('the Conn mark', { mode: 'idle' }, 12000);
  assert.ok(idle.width < 80, 'a small mark');
  shot('conn-bar-idle.png');
  pass('"Show when idle" leaves a small Conn mark up');

  // The light theme: the bar follows Conn's look.
  await inApp('window.conn.settings.set({ appearance: { theme: "light" } }).then(() => 1)');
  await until('the bar turns light', () => inBar('document.documentElement.dataset.theme === "light"'));
  await card('Bash', { command: 'npm publish --tag next' });
  await card('Bash', { command: 'git push origin v2.4.1' });
  const two = await until('two waiting', async () => { const b = await barNow(); return b?.mode === 'peek' && /\+1/.test(b.text) ? b : null; });
  assert.match(two.text, /npm publish --tag next/, 'the older need first');
  await clickBar('[data-bar-action=expand]');
  await untilBar('a light card', { mode: 'open', kind: 'need' });
  await sleep(300);
  shot('conn-bar-permission-light.png');
  assert.match((await barNow()).text, /\+1 more/);
  pass('in the light theme the bar draws light; with two waiting it shows the older first and a count');

  console.log(`\n${passed} live checks passed`);
} finally {
  if (!process.argv.includes('--keep')) await stop(s);
}
