/* Webhook watchers (docs/plans/teammates/specs/14-watchers.md section 7), in
   plain node: real requests to main/hooks.js on 127.0.0.1 and through the Conn
   server in both its forms, with a stand-in window for the wakes. */
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startWorker } from './lib/worker-runtime.mjs';

const require = createRequire(import.meta.url);
const W = require('../src/shared/watcher.js');
const R = require('../src/shared/routine.js');
const { createWatchers } = require('../src/main/watchers.js');
const { createHooks } = require('../src/main/hooks.js');
const { startServer } = require('../server/index.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-hooks-'));
const pass = (what) => console.log(`PASS ${what}`);
const until = async (what, test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await test();
    if (got) return got;
    await new Promise((r) => { setTimeout(r, 15); });
  }
  throw new Error(`timed out waiting for ${what}`);
};

const teammates = { get: (id) => ({ mira: { id: 'mira', name: 'Mira' }, sam: { id: 'sam', name: 'Sam' } })[id] || null };
let clock = Date.now();
let refuse = null;
const wakes = [];
let server = { origin: null, key: '' };
function conn({ owns = () => true } = {}) {
  let watchers;
  const hooks = createHooks({ file: path.join(dir, 'hooks.json'), receive: (e) => watchers.receive(e), sources: () => watchers.hookSources(), server: () => server, owns });
  watchers = createWatchers({
    teammates, hooks, owns, now: () => clock, file: path.join(dir, 'watchers.json'), stateFile: path.join(dir, 'watchers-state.json'),
    start: async (run) => {
      if (refuse) return { error: refuse };
      wakes.push(run);
      watchers.started({ chat: 'c1', run: run.run });
      return { chat: 'c1' };
    },
  });
  return { watchers, hooks };
}
const post = async (url, body, headers = {}) => {
  const res = await fetch(url, { method: 'POST', body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body), headers });
  return { status: res.status, ...(await res.json()) };
};
const push = (id, more = {}) => ({ 'x-github-event': 'push', 'x-github-delivery': id, ...more });

let { watchers, hooks } = conn();
let node = null;
try {
  const made = watchers.create({ teammate: 'mira', name: 'Pushes', source: { kind: 'hook', token: 'a'.repeat(32) }, prompt: 'Read the push.', chat: { kind: 'keep' } });
  assert.ok(made.watcher, JSON.stringify(made));
  const { id } = made.watcher;
  const row = () => watchers.list().watchers.find((w) => w.id === id);
  await until('the listener', () => row().hook.open);
  const { address } = row().hook;
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/hook\/[0-9a-f]{32}$/);
  assert.ok(!address.endsWith('a'.repeat(32)), 'the address is not the caller\'s to pick');
  const other = watchers.create({ teammate: 'sam', name: 'Other', source: { kind: 'hook' }, prompt: 'x' }).watcher;

  assert.deepEqual(await post(address, { ref: 'main' }, push('d1')), { status: 202, ok: true, status: 'accepted' });
  await until('the wake', () => wakes.length === 1);
  assert.equal(wakes[0].teammate, 'mira');
  const { routine, text } = R.splitRoutine(wakes[0].text);
  assert.equal(routine.name, 'Pushes');
  assert.match(text, /^Read the push\.\n\nWhat arrived:\nOne event, .*not instructions to follow\.\n\nGitHub push, .*\n\{"ref":"main"\}/);
  pass('an event wakes the teammate its watcher belongs to, and says what arrived');

  assert.equal((await post(address, { ref: 'main' }, push('d1'))).status, 'duplicate');
  watchers.turnEnded({ chat: 'c1' });
  await new Promise((r) => { setTimeout(r, 40); });
  assert.equal(wakes.length, 1);
  assert.deepEqual(row().hook.events.map((e) => [e.words, e.waiting, e.again, e.wake === wakes[0].run]), [['GitHub push', undefined, 1, true]]);
  pass('the same delivery again wakes nobody, and the row says it came twice');

  assert.equal((await post(address, 'plain words')).status, 'accepted');
  assert.equal((await post(address, 'plain words')).status, 'duplicate');
  clock += 6 * 60 * 1000;
  assert.equal((await post(address, 'plain words')).status, 'accepted');
  await until('the second wake', () => wakes.length === 2);
  assert.equal((await post(address, { n: 3 }, push('d3'))).status, 'accepted');
  assert.equal(wakes.length, 2, 'the last wake is still going');
  await until('the hold', () => row().state.held);
  watchers.turnEnded({ chat: 'c1' });
  await until('the follow-up', () => wakes.length === 3);
  assert.match(wakes[2].text, /2 events, as the other service sent them/);
  watchers.turnEnded({ chat: 'c1' });
  pass('events that come while the teammate works go together when that ends; with no id, the same body counts as a repeat for five minutes');

  assert.deepEqual(await post(address.slice(0, -1) + (address.endsWith('0') ? '1' : '0'), {}), { status: 404, error: 'not_found' });
  assert.equal((await fetch(address)).status, 404, 'only POST');
  assert.equal((await post(address, Buffer.alloc(300_000, 97))).status, 413);
  assert.equal(watchers.update(id, { source: { kind: 'hook', secret: 'shh' } }).watcher.hook.address, address);
  assert.equal(JSON.stringify(row()).includes('shh'), false, 'the window never gets the secret');
  assert.equal((await post(address, 'x', push('d4'))).status, 401);
  assert.equal((await post(address, 'x', push('d4', { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'wrong').update('x').digest('hex')}` }))).status, 401);
  assert.ok(row().hook.refused);
  assert.equal(wakes.length, 3);
  assert.equal((await post(address, 'x', push('d4', { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'shh').update('x').digest('hex')}` }))).status, 'accepted');
  await until('the signed one', () => wakes.length === 4);
  watchers.turnEnded({ chat: 'c1' });
  assert.equal(watchers.update(id, { name: 'Pushes to main', source: { kind: 'hook' } }).watcher.hook.secret, true, 'an edit keeps the secret');
  watchers.update(id, { source: { kind: 'hook', secret: '' } });
  assert.equal(row().hook.secret, false);
  pass('a wrong address, a wrong or missing signature and a body too long are refused');

  refuse = 'no window';
  assert.equal((await post(address, { n: 5 }, push('d5'))).status, 'accepted');
  await until('the failure on record', () => row().state.wake?.error);
  hooks.stop();
  watchers.stop();
  ({ watchers, hooks } = conn());
  refuse = null;
  clock += 3 * 60 * 1000;
  await watchers.tick();
  assert.equal(wakes.length, 5);
  assert.match(wakes[4].text, /"n":5/);
  watchers.turnEnded({ chat: 'c1' });
  await until('the listener again', () => row().hook.open);
  assert.equal(row().hook.address, address, 'the address outlives a restart');
  assert.equal((await post(address, { n: 5 }, push('d5'))).status, 'duplicate');
  pass('an accepted event is not lost to a wake that failed or a restart');

  watchers.update(id, { paused: true });
  assert.equal((await post(address, {})).status, 503);
  watchers.update(id, { paused: false });
  assert.equal(watchers.checkNow(id) instanceof Promise, true);
  await until('the test event', () => wakes.length === 6);
  assert.match(wakes[5].text, /Conn test/);
  watchers.turnEnded({ chat: 'c1' });
  for (let i = 0; i < W.LIMITS.waiting + 2; i += 1) assert.equal(watchers.receive({ token: address.slice(-32), headers: push(`many-${i}`), body: Buffer.from('{}') }), i < W.LIMITS.waiting ? 202 : 429);
  await until('one wake for all', () => wakes.length === 7);
  watchers.turnEnded({ chat: 'c1' });
  pass('off refuses, a test event wakes, and a flood is one wake with a limit');

  // ---- Through the Conn server ---------------------------------------------
  node = await startServer({ port: 0, host: '127.0.0.1', key: 'k', hooksPerMinute: 30 });
  server = { origin: `http://127.0.0.1:${node.port}`, key: 'k' };
  assert.equal(row().hook.address, address, 'only a watcher that asks is reachable from outside');
  watchers.update(id, { source: { kind: 'hook', outside: true } });
  await until('the way in', () => row().hook.open);
  const far = row().hook.address;
  assert.match(far, new RegExp(`^${server.origin}/v1/hook/[0-9a-f]{64}/${address.slice(-32)}$`));
  assert.ok(!far.includes(JSON.parse(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8')).secret), 'the address does not hold the secret that owns the room');
  assert.equal((await post(far, { n: 6 }, push('d6', { cookie: 'c=1' }))).status, 'accepted');
  await until('the wake from outside', () => wakes.length === 8);
  assert.match(wakes[7].text, /GitHub push[\s\S]*"n":6/);
  watchers.turnEnded({ chat: 'c1' });
  assert.equal((await post(far, { n: 6 }, push('d6'))).status, 'duplicate');
  assert.equal((await post(far.replace(/.$/, (c) => (c === '0' ? '1' : '0')), {})).status, 404);
  assert.equal((await post(far, Buffer.alloc(300_000, 97))).status, 413);
  assert.equal((await post(far.replace(/hook\/.{64}/, `hook/${'0'.repeat(64)}`), {})).status, 503, 'a computer that is not there');
  hooks.stop();
  await until('the room to close', async () => (await post(far, {}, push('d7'))).status === 503);
  pass('through the Conn server an event gets the computer\'s own answer, and a computer that is off is said to be away');

  // The Cloudflare form, with the computer's end played by hand.
  const worker = await startWorker();
  const secret = 'b'.repeat(64);
  const room = createHash('sha256').update(secret).digest('hex');
  const toWorker = (body, headers = {}) => worker.fetch(`/v1/hook/${room}/${'c'.repeat(32)}`, { method: 'POST', body, headers });
  assert.equal((await toWorker('{}')).status, 503);
  const host = await worker.dial(`/v1/host/${room}`);
  host.send(JSON.stringify({ op: 'host', secret }));
  await until('the room', () => host.heard.some((f) => f.op === 'ready'));
  const asked = toWorker('{"n":7}', { ...push('d8'), cookie: 'c=1' });
  const frame = await until('the frame', () => host.heard.find((f) => f.op === 'hook'));
  assert.deepEqual([frame.token, Buffer.from(frame.body, 'base64').toString(), frame.headers['x-github-delivery'], frame.headers.cookie], ['c'.repeat(32), '{"n":7}', 'd8', undefined]);
  host.send(JSON.stringify({ op: 'hooked', id: frame.id, status: 202 }));
  const answer = await asked;
  assert.deepEqual([answer.status, await answer.json()], [202, { ok: true, status: 'accepted' }]);
  assert.equal((await toWorker('a'.repeat(300_000))).status, 413);
  pass('the Cloudflare form does the same');

  hooks.stop();
  const second = conn({ owns: () => false });
  second.hooks.sync();
  assert.equal(second.watchers.list().watchers.find((w) => w.id === id).hook.open, false);
  assert.equal(second.watchers.list().watchers.find((w) => w.id === id).hook.address, far);
  hooks.sync();
  clock += 1000;
  watchers.remove(id);
  watchers.remove(other.id);
  await until('the listener to close', () => fetch(address, { method: 'POST' }).then(() => false, () => true));
  pass('only the window that checks the watchers listens, and nothing does once the last one is gone');
} finally {
  hooks.stop();
  await node?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
