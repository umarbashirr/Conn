/* Live proof that a teammate's chat shows its work while the side panel is
   shut. Boots Conn hidden with the real claude CLI on the local stand-in; a
   teammate reads a file, opens the shop and uses the coupon.

   - the chat shows a picture of the page, its site and the steps so far;
   - the picture is a live one, and the page is still at work under it;
   - a click on it opens the side panel on that page, and the card goes;
   - shutting the panel brings it back, and the turn's end takes it away.

     npx vite build && node scripts/teammate-work-live.mjs

   Screenshots land in $CONN_VERIFY_SHOTS (default /tmp/verify-evidence). */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot, stop, evaluate, shot, click, key, type } from '../.claude/skills/verify/drive.mjs';

const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
fs.mkdirSync(SHOTS, { recursive: true });
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = await boot({ xvfb: true, claude: true });
const server = spawn('node', ['server.mjs'], { cwd: s.project });
const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
async function until(label, test, ms = 20000) {
  for (const end = Date.now() + ms; ;) {
    const hit = await test();
    if (hit) return hit;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(120);
  }
}
const seen = async () => JSON.parse(await inApp(`(() => {
  const card = document.querySelector('[data-teammate-work]');
  const img = card?.querySelector('[data-live-page]');
  return JSON.stringify({ word: document.querySelector('[data-typing-bubble]')?.innerText || '', card: card?.innerText || '', src: img?.src || '', wide: img?.naturalWidth || 0 });
})()`));

try {
  const url = await new Promise((r) => server.stdout.on('data', (d) => { const m = /http:\/\/localhost:\d+\//.exec(d); if (m) r(m[0]); }));
  const { teammate } = await inApp(`window.conn.teammates.create(${J({ name: 'Tally', role: 'Checks the shop', dir: s.project, mode: 'bypass' })})`);
  const row = `[data-teammate="${teammate.id}"]`;
  await until('the teammate', () => inApp(`!!document.querySelector(${J(row)})`));
  await click(s, `css=${row}`);
  await until('its chat', () => inApp(`!!document.querySelector('[data-teammate-pill="${teammate.id}"]')`));
  await inApp('document.querySelector(\'#composer [contenteditable="true"]\').focus()');
  const step = (tool, args) => `tool mcp__preview__browser_${tool} ${J(args)}`;
  await type(s, [
    'read index.html', step('navigate', { url }), 'wait 4',
    step('fill', { target: '#coupon', value: 'SAVE10' }), step('click', { target: '#apply' }), 'wait 3',
    step('batch', { actions: [{ tool: 'snapshot' }, { tool: 'wait', ms: 10000 }] }), 'say: The coupon works.',
  ].join(' ;; '), { enter: true });

  const first = await until('the page in the chat', async () => { const v = await seen(); return v.src ? v : null; }, 40000);
  assert.ok(first.card.includes(new URL(url).host), first.card);
  assert.match(first.card, /Read index\.html\nOpened a page/);
  assert.ok(first.wide > 300, `${first.wide} wide`);

  const waiting = await until('the step inside a batch', async () => { const v = await seen(); return /^waiting/.test(v.word) ? v : null; });
  assert.notEqual(waiting.src, first.src, 'the picture moves with the page');
  await shot(s, path.join(SHOTS, 'work-in-chat.png'));

  await click(s, 'css=[data-teammate-work] button');
  await until('the side panel on that page', async () => !(await seen()).card && await inApp(`(document.querySelector('section#right')?.offsetWidth || 0) > 200`), 4000);
  await shot(s, path.join(SHOTS, 'work-in-panel.png'));
  await key(s, 'Ctrl+Shift+B');
  await until('the card back', async () => (await seen()).src, 4000);

  await until('the reply', () => inApp(`document.querySelector('[data-chat-column]').innerText.includes('The coupon works.') && !document.querySelector('[data-teammate-work]')`));
  console.log('teammate-work-live: all passed');
} finally {
  server.kill();
  await stop(s);
}
