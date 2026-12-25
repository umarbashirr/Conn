/* Live proof that a chat stopped by a plan limit carries on by itself. Three
   hidden Conns side by side, about a minute and a half:

   card    the stand-in agent runs out of its plan. With the setting off the
           card only offers to wait; with it on the chat waits by itself, what
           is queued stays put, Cancel and Carry on now work, and a minute
           after the reset it goes on with no one touching it.
   reopen  a real claude transcript (local stand-in API) whose wait was left by
           a Conn that is gone: the chat says it is waiting, and after a reload
           it is opened again and carried on.
   mate    the same card in a teammate's chat.

     npx vite build && node scripts/limit-resume-live.mjs

   Screenshots land in $CONN_VERIFY_SHOTS (default /tmp/verify-evidence). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot, stop, evaluate, shot, click, say, type } from '../.claude/skills/verify/drive.mjs';

const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
fs.mkdirSync(SHOTS, { recursive: true });
const J = JSON.stringify;
const TEXT = 'The usage limit has reset. Carry on from where you stopped.';
async function until(label, test, ms = 8000) {
  for (const end = Date.now() + ms; ;) {
    const hit = await test();
    if (hit) return hit;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}
const waitsIn = (s) => { try { return JSON.parse(fs.readFileSync(path.join(s.home || path.join(s.dir, 'home'), '.conn', 'limit-resume.json'), 'utf8')).waiting; } catch { return []; } };
async function spend(emit, seconds) {
  await emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + seconds } });
  await emit({ type: 'assistant', parent_tool_use_id: null, error: 'rate_limit', message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your session limit" }] } });
  await emit({ type: 'result', subtype: 'success', is_error: true, duration_ms: 900, result: "You've hit your session limit" });
}
const focus = '#composer [contenteditable="true"]';

async function card() {
  const s = await boot({ xvfb: true });
  const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
  const inMain = (expr) => evaluate(s, expr, { main: true });
  const cardText = () => inApp(`[...document.querySelectorAll('[data-turn-error]')].at(-1)?.innerText || ''`);
  const waiting = () => inApp(`!!document.querySelector('[data-limit-wait]')`);
  const sent = async () => JSON.parse(await inMain('JSON.stringify(globalThis.__sent)'));
  const ask = async (text) => { await inApp(`document.querySelector(${J(focus)}).focus()`); await type(s, text, { enter: true }); };
  const emit = (m) => inMain(`globalThis.__agent.emit('message', ${J(m)})`);
  const runOut = (seconds) => spend(emit, seconds);
  try {
    await say(s, 'Reading the cart page first.', { open: true, prompt: 'Fix the header' });
    await inMain('(globalThis.__sent = [], globalThis.__agent.send = (text) => { globalThis.__sent.push(text); }, 1)');

    await runOut(3600);
    await until('the card', async () => (await cardText()).includes('Carry on when it resets'));
    assert.equal(await waiting(), false, 'off: nothing waits by itself');
    await shot(s, path.join(SHOTS, 'limit-off.png'));
    await click(s, 'Carry on when it resets');
    await until('the wait', waiting);
    await until('it on disk', () => waitsIn(s).length === 1);
    await shot(s, path.join(SHOTS, 'limit-waiting.png'));
    await click(s, 'Cancel');
    await until('no wait', async () => !(await waiting()) && waitsIn(s).length === 0);
    assert.match(await cardText(), /Carry on when it resets/);

    await inApp(`window.conn.settings.set({ chat: { resumeAfterLimit: true } })`);
    assert.equal(await waiting(), false, 'a cancelled wait stays cancelled');
    await ask('Now the footer');
    await until('the message', async () => (await sent()).length === 1);
    await ask('And then the tests'); // queued behind the running turn
    await runOut(3600);
    await until('the wait by itself', waiting);
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual(await sent(), ['Now the footer'], 'the queue stays put');
    const [row] = waitsIn(s);
    assert.equal(row.provider, 'claude');
    assert.equal(row.project, fs.realpathSync(s.project));
    await click(s, 'Carry on now');
    await until('it carrying on', async () => (await sent())[1] === TEXT);
    await until('the wait gone', async () => !(await waiting()) && waitsIn(s).length === 0);
    assert.equal((await sent()).length, 2, 'the queued message waits its turn');

    // Out again, and nobody touches it.
    const armed = Date.now();
    await runOut(2);
    await until('waiting again', waiting);
    await until('the timed start', async () => (await sent()).length === 3, 90000);
    const took = Date.now() - armed;
    assert.ok(took > 60000, `started ${took} ms after`);
    assert.equal((await sent())[2], TEXT);
    await emit({ type: 'result', subtype: 'success', duration_ms: 900 });
    await until('the queued message after it', async () => (await sent())[3] === 'And then the tests');
    await shot(s, path.join(SHOTS, 'limit-carried-on.png'));
    await inApp(`window.connChat.settings('chat')`);
    await until('the switch', () => inApp(`document.querySelector('[data-slot=chat-resume-after-limit]')?.getAttribute('aria-checked') === 'true'`));
    await inApp(`document.querySelector('[data-slot=chat-resume-after-limit]').scrollIntoView({ block: 'center' })`);
    await shot(s, path.join(SHOTS, 'limit-setting.png'));
    return `card: ok, started ${Math.round(took / 1000)} s after the limit`;
  } finally {
    await stop(s);
  }
}

async function reopen() {
  const s = await boot({ xvfb: true, claude: true });
  const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
  const body = () => inApp(`document.querySelector('[data-chat-column]')?.innerText || ''`);
  try {
    await inApp(`document.querySelector(${J(focus)}).focus()`);
    await type(s, 'say: Half of it is done.', { enter: true });
    await until('the first turn', async () => (await body()).includes('Half of it is done.'), 30000);
    const root = path.join(s.dir, 'home', '.claude', 'projects');
    const file = await until('its transcript', () => fs.readdirSync(root, { recursive: true }).find((f) => f.endsWith('.jsonl')));
    const session = path.basename(file, '.jsonl');
    const before = fs.readFileSync(path.join(root, file), 'utf8').split('\n').length;

    const conn = path.join(s.dir, 'home', '.conn');
    const at = Date.now() - 35000; // due 25 s from now, so the wait is seen first
    const dead = 2 ** 22 + 1; // above the largest pid Linux hands out
    fs.writeFileSync(path.join(conn, 'limit-resume.json'), J({ waiting: [{
      id: 'lr_left', pid: dead, chat: 'c1', session, provider: 'claude', project: fs.realpathSync(s.project), title: 'Half done', mode: 'plan', at,
    }] }));
    await until('the line at the foot', () => inApp(`!!document.querySelector('[data-limit-wait]')`), 16000);
    await shot(s, path.join(SHOTS, 'limit-foot.png'));
    await inApp('(window.__old = true, 1)');
    await evaluate(s, `(electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL())).webContents.reload(), 1)`, { main: true });
    await until('a new page', () => inApp('!window.__old && !!window.conn').catch(() => false), 15000);
    await until('the wait picked up', () => inApp(`window.conn?.limits.list().then((r) => r.length === 1 && r[0].chat === '')`).catch(() => false), 15000);
    await until('it carried on', () => fs.readFileSync(path.join(root, file), 'utf8').includes(TEXT), 60000);
    await until('no wait left', () => waitsIn(s).length === 0);
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    assert.ok(lines.length > before, 'the same session goes on');
    const asked = lines.filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.type === 'user' && J(l.message).includes(TEXT));
    assert.equal(asked.permissionMode, 'plan', 'in the mode it stopped in');
    assert.ok(!(await body()).includes(TEXT), 'in the background: the chat on screen stays');
    await inApp(`window.connRail.refresh()`);
    await shot(s, path.join(SHOTS, 'limit-reopened.png'));
    return 'reopen: ok';
  } finally {
    await stop(s);
  }
}

async function mate() {
  const s = await boot({ xvfb: true });
  const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
  const waiting = () => inApp(`!!document.querySelector('[data-bot-failed] [data-limit-wait]')`);
  try {
    const { teammate } = await inApp(`window.conn.teammates.create(${J({ name: 'Tally', role: 'Checks the shop', dir: s.project })})`);
    await until('the teammate', () => inApp(`!!document.querySelector('[data-teammate="${teammate.id}"]')`));
    await click(s, `css=[data-teammate="${teammate.id}"]`);
    await until('its chat', () => inApp(`!!document.querySelector('[data-teammate-pill="${teammate.id}"]')`));
    await say(s, 'Looking at the cart.', { open: true, prompt: 'Check the shop' });
    await spend((m) => evaluate(s, `globalThis.__agent.emit('message', ${J(m)})`, { main: true }), 3600);
    await until('the offer', () => inApp(`document.querySelector('[data-bot-failed]')?.innerText.includes('Carry on when it resets')`));
    await shot(s, path.join(SHOTS, 'limit-mate-offer.png'));
    await click(s, 'Carry on when it resets');
    await until('the wait', waiting);
    await until('it on disk', () => waitsIn(s)[0]?.teammate === teammate.id);
    await shot(s, path.join(SHOTS, 'limit-mate-waiting.png'));
    await click(s, 'Cancel');
    await until('no wait', async () => !(await waiting()) && !waitsIn(s).length);
    return 'mate: ok';
  } finally {
    await stop(s);
  }
}

const which = { card, reopen, mate };
const runs = await Promise.allSettled((process.argv[2] ? [process.argv[2]] : Object.keys(which)).map((n) => which[n]()));
for (const r of runs) console.log(r.status === 'fulfilled' ? r.value : `FAILED ${r.reason.stack}`);
if (runs.some((r) => r.status === 'rejected')) process.exit(1);
console.log('limit-resume-live: all passed');
