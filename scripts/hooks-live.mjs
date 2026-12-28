/* Live proof of a webhook watcher, in a hidden Conn with the real claude CLI
   on the local stand-in API and a Conn server of its own on 127.0.0.1. The
   watcher is added in the teammate's editor; a GitHub push is then sent to its
   address through the server, and the teammate reads it in its chat.

     npx vite build && node scripts/hooks-live.mjs [folder for screenshots] */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { boot, stop, evaluate, shot, click, type } from '../.claude/skills/verify/drive.mjs';

const { startServer } = createRequire(import.meta.url)('../server/index.js');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'verify-evidence');
fs.mkdirSync(SHOTS, { recursive: true });
const until = async (what, test, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await test();
    if (got) return got;
    await new Promise((r) => { setTimeout(r, 200); });
  }
  throw new Error(`timed out waiting for ${what}`);
};

const server = await startServer({ port: 0, host: '127.0.0.1' });
const s = await boot({ claude: true });
const js = (code) => evaluate(s, code, { awaitPromise: true });
const text = (css) => js(`document.querySelector(${JSON.stringify(css)})?.innerText || ''`);
const fill = async (css, value) => { await js(`document.querySelector(${JSON.stringify(css)}).focus()`); await type(s, value); };
try {
  await js(`window.conn.settings.set({ server: { url: 'http://127.0.0.1:${server.port}' } }).then(() => 1)`);
  const made = JSON.parse(await js(`window.conn.teammates.create({ name: 'Mira', dir: ${JSON.stringify(s.project)}, mode: 'ask' }).then((r) => JSON.stringify(r))`));
  const id = made.teammate?.id || made.id;
  assert.ok(id, JSON.stringify(made));
  await until('the row', () => js(`!!document.querySelector('[data-teammate="${id}"]')`));
  await click(s, `css=[data-teammate="${id}"]`);
  await until('the pill', () => js(`!!document.querySelector('[data-teammate-pill="${id}"]')`));
  await click(s, `css=[data-teammate-pill="${id}"]`);
  await until('the editor', () => js(`!!document.querySelector('[data-action=add-watcher]') || !!document.querySelector('[role=dialog]')`));
  if (!await js(`!!document.querySelector('[data-action=add-watcher]')`)) console.log(await js(`document.querySelector('[role=dialog]').innerText.slice(0, 1500)`));
  await js(`document.querySelector('[data-action=add-watcher]').scrollIntoView({ block: 'center' })`);
  await click(s, 'css=[data-action=add-watcher]');
  await click(s, 'css=[data-slot=watcher-kind]');
  await click(s, 'Webhook');
  await fill('#watcher-name', 'Shop pushes');
  await fill('#watcher-secret', 'shh');
  await fill('#watcher-prompt', 'say: One commit was pushed to main.');
  await js(`document.querySelector('[data-slot=watcher-form]').scrollIntoView({ block: 'center' })`);
  await shot(s, path.join(SHOTS, 'hook-form.png'));
  await click(s, 'css=[data-action=save-watcher]');
  const address = await until('the address', () => js(`document.querySelector('[data-slot=hook-address]')?.title || ''`));
  assert.match(address, new RegExp(`^http://127\\.0\\.0\\.1:${server.port}/v1/hook/`));
  await until('the way in', async () => (await js(`window.conn.watchers.list({}).then((r) => r.watchers[0].hook.open)`)) === true);
  console.log('PASS a webhook is added in the editor and has an address');

  const body = JSON.stringify({ ref: 'refs/heads/main', commits: [{ message: 'Free shipping over $50' }] });
  const send = (id2, secret) => fetch(address, {
    method: 'POST', body,
    headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': id2, 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` },
  }).then((r) => r.status);
  assert.equal(await send('d1', 'wrong'), 401);
  await until('the refusal in the row', async () => (await text('[data-slot=watcher-status]')).includes('signature did not match'));
  assert.equal(await send('d1', 'shh'), 202);
  assert.equal(await send('d1', 'shh'), 200);
  await until('the delivery in the row', async () => /GitHub push, woke Mira, sent 2 times/.test(await text('[data-slot=hook-events]')));
  await js(`document.querySelector('[data-slot=teammate-watchers]').scrollIntoView({ block: 'center' })`);
  await shot(s, path.join(SHOTS, 'hook-row.png'));
  console.log('PASS a wrong signature is refused, the push wakes the teammate once, and the row shows both');

  await click(s, 'Open chat');
  await until('the reply', async () => (await js('document.body.innerText')).includes('One commit was pushed to main.'), 40000);
  await until('the wake to end', async () => (await js(`window.conn.watchers.list({}).then((r) => !r.watchers[0].state.running)`)) === true);
  const asked = fs.readFileSync(path.join(s.dir, 'request.log'), 'utf8');
  assert.match(asked, /was sent something by another service/);
  await shot(s, path.join(SHOTS, 'hook-chat.png'));
  console.log('PASS the teammate read it in its own chat, under the watcher\'s name');
} catch (e) {
  await shot(s, path.join(SHOTS, 'hook-failed.png')).catch(() => {});
  throw e;
} finally {
  await stop(s);
  await server.stop();
}
