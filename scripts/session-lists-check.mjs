/* The processes that list past chats: when one is started, and that it goes.
     node scripts/session-lists-check.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-session-lists-'));
process.env.HOME = home;
process.env.CODEX_HOME = path.join(home, '.codex');
fs.mkdirSync(process.env.CODEX_HOME);

// The helpers' thirty idle seconds, run as 400ms.
const IDLE = 400;
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms === 30000 ? IDLE : ms, ...a);
const sleep = (ms) => new Promise((r) => realTimeout(r, ms));

const { createSessionLists, FRESH_MS, SETTLE_MS } = require('../src/main/session-lists.js');
const { createAcpHistory } = require('../src/main/providers/acp-history.js');

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok    ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}\n      ${e.stack}`); }
}

function fake(extra = {}) {
  const h = { startsProcess: true, asked: 0, answer: [{ id: 'a', title: 'A', at: 1 }], ...extra };
  h.listSessions = async () => { h.asked += 1; return h.answer; };
  return h;
}

await check('a list is asked for once, then again when it is old', async () => {
  let t = 1e9;
  const lists = createSessionLists({ now: () => t });
  const h = fake();
  await lists.list('grok', h, '/p');
  t += FRESH_MS - 1;
  assert.deepEqual(await lists.list('grok', h, '/p'), h.answer);
  assert.equal(h.asked, 1);
  await lists.list('grok', h, '/other');
  assert.equal(h.asked, 2, 'each folder has its own');
  t += 1;
  await lists.list('grok', h, '/p');
  assert.equal(h.asked, 3);
});

await check('an agent Conn is running is always asked, until it has settled', async () => {
  let t = 1e9;
  const lists = createSessionLists({ now: () => t });
  const h = fake();
  const other = fake();
  await lists.list('grok', h, '/p');
  await lists.list('cursor', other, '/p');
  lists.used('grok');
  await lists.list('grok', h, '/p');
  t += SETTLE_MS - 1;
  await lists.list('grok', h, '/p');
  assert.equal(h.asked, 3);
  t += 1;
  await lists.list('grok', h, '/p');
  await lists.list('grok', h, '/p');
  assert.equal(h.asked, 4, 'the first list after it settled stands');
  await lists.list('cursor', other, '/p');
  assert.equal(other.asked, 1, 'another agent is left alone');
});

await check('a store that can be statted decides by itself', async () => {
  let t = 1e9;
  let stamp = 's1';
  const lists = createSessionLists({ now: () => t });
  const h = fake({ storeStamp: () => stamp });
  await lists.list('codex', h, '/p');
  t += FRESH_MS * 10;
  await lists.list('codex', h, '/p');
  assert.equal(h.asked, 1, 'age does not matter');
  stamp = 's2';
  await lists.list('codex', h, '/p');
  assert.equal(h.asked, 2, 'a write outside Conn shows at once');
  stamp = null;
  await lists.list('codex', h, '/p');
  await lists.list('codex', h, '/p');
  assert.equal(h.asked, 4, 'with nothing to stat it is asked each time');
});

await check('a CLI that cannot answer keeps its last list, and is asked again', async () => {
  let t = 1e9;
  const lists = createSessionLists({ now: () => t });
  const h = fake();
  const rows = await lists.list('grok', h, '/p');
  t += FRESH_MS;
  h.answer = null;
  assert.deepEqual(await lists.list('grok', h, '/p'), rows);
  h.answer = [];
  assert.deepEqual(await lists.list('grok', h, '/p'), [], 'no chats is an answer');
  assert.equal(h.asked, 3);
});

await check('titles that ran out of time are finished by the next refresh', async () => {
  const lists = createSessionLists();
  const h = fake({ answer: [{ id: 'a', title: 'Grok chat', at: 1, unresolved: true }] });
  assert.deepEqual(await lists.list('grok', h, '/p'), [{ id: 'a', title: 'Grok chat', at: 1 }]);
  await lists.list('grok', h, '/p');
  assert.equal(h.asked, 2);
});

await check('a deleted chat does not come back, even when the CLI stops answering', async () => {
  const lists = createSessionLists();
  const h = fake();
  await lists.list('grok', h, '/p');
  lists.forget('grok');
  h.answer = null;
  assert.deepEqual(await lists.list('grok', h, '/p'), []);
});

await check('Claude Code, read from disk, is never remembered', async () => {
  let n = 0;
  const lists = createSessionLists();
  const h = { listSessions: () => { n += 1; return []; } };
  await lists.list('claude', h, '/p');
  await lists.list('claude', h, '/p');
  assert.equal(n, 2);
  assert.ok(!require('../src/main/history.js').startsProcess);
});

await check('the next launch has the lists at once, and asks again once the window is up', async () => {
  const file = path.join(home, 'lists.json');
  let t = 1e12;
  const h = fake();
  const c = fake();
  const first = createSessionLists({ now: () => t, file });
  await Promise.all([first.list('grok', h, '/p'), first.list('cursor', c, '/p')]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  let up;
  let told = 0;
  const lists = createSessionLists({ now: () => t, file, idle: new Promise((r) => { up = r; }), changed: () => { told += 1; } });
  const old = h.answer;
  h.answer = [{ id: 'b', title: 'B', at: 2 }, ...old];
  assert.deepEqual(await lists.list('grok', h, '/p'), old);
  assert.deepEqual(await lists.list('grok', h, '/p'), old);
  await lists.list('cursor', c, '/p');
  await sleep(20);
  assert.equal(h.asked + c.asked, 2, 'nothing starts before the window is up');
  up();
  await sleep(20);
  assert.equal(h.asked, 2);
  assert.equal(c.asked, 2);
  assert.equal(told, 1, 'only what moved is told');
  assert.deepEqual(await lists.list('grok', h, '/p'), h.answer);
  assert.equal(h.asked, 2);
});

await check('a list kept for the next launch is not shown over a chat run or deleted since', async () => {
  const file = path.join(home, 'lists-2.json');
  const h = fake();
  const idle = new Promise(() => {});
  await createSessionLists({ file }).list('grok', h, '/p');
  const ran = createSessionLists({ file, idle });
  ran.used('grok');
  h.answer = [{ id: 'b', title: 'B', at: 2 }];
  assert.deepEqual(await ran.list('grok', h, '/p'), h.answer);
  ran.forget('grok');
  h.answer = null;
  assert.deepEqual(await createSessionLists({ file, idle }).list('grok', h, '/p'), []);
});

await check('a store that has not moved since the last launch is not asked at all', async () => {
  const file = path.join(home, 'lists-3.json');
  let stamp = 's1';
  const h = fake({ storeStamp: () => stamp });
  await createSessionLists({ file }).list('codex', h, '/p');
  await createSessionLists({ file }).list('codex', h, '/p');
  await sleep(20);
  assert.equal(h.asked, 1);
  stamp = 's2';
  await createSessionLists({ file }).list('codex', h, '/p');
  await sleep(20);
  assert.equal(h.asked, 2);
});

await check('a file of lists that cannot be read is no list', async () => {
  const file = path.join(home, 'lists-4.json');
  fs.writeFileSync(file, '{"grok":{"/p":{}},');
  const h = fake();
  assert.deepEqual(await createSessionLists({ file }).list('grok', h, '/p'), h.answer);
});

// ---------------------------------------------------------------- real processes

const pids = path.join(home, 'pids');
const started = () => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').trim().split('\n').map(Number) : []);
const running = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const agent = path.join(home, 'agent');
fs.writeFileSync(path.join(home, 'agent.cjs'), `
require('fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n');
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, method, params } = JSON.parse(l);
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (method === 'session/list') return send({ id, result: { sessions: [{ sessionId: 'aaaaaaaa-1', title: 'One', updatedAt: '2026-01-01T00:00:00Z' }] } });
  if (method === 'session/load') return setTimeout(() => {
    send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hello' } } } });
    send({ id, result: {} });
  }, ${IDLE * 3});
});`);
fs.writeFileSync(agent, `#!/bin/sh\nexec "${process.execPath}" "${home}/agent.cjs"\n`, { mode: 0o755 });

await check('an ACP helper goes once idle, and not while a slow chat loads', async () => {
  const h = createAcpHistory({ spec: { binary: () => agent }, label: 'Mock' });
  try {
    assert.equal((await h.listSessions(home)).length, 1);
    const t = await h.readSession(home, 'aaaaaaaa-1');
    assert.equal(t.messages.length, 1);
    assert.equal(started().length, 1, 'one process served both');
    assert.ok(running(started()[0]), 'still up just after an answer');
    await sleep(IDLE * 3);
    assert.ok(!running(started()[0]), 'gone once idle');
    assert.equal((await h.listSessions(home)).length, 1, 'and started again when needed');
    assert.equal(started().length, 2);
  } finally { h.close(); }
});

await check('an ACP CLI that will not start answers null', async () => {
  const h = createAcpHistory({ spec: { binary: () => null }, label: 'Mock' });
  assert.equal(await h.listSessions(home), null);
  h.close();
});

await check('a codex helper goes once idle, and its index says when a chat was written', async () => {
  const { preferBinary } = require('../src/main/codex-driver.js');
  const codex = require('../src/main/codex-history.js');
  const pidFile = path.join(home, 'codex-pids');
  const bin = path.join(home, 'codex');
  fs.writeFileSync(bin, `#!/bin/sh\necho $$ >> "${pidFile}"\nMOCK_CODEX_REASON=1 exec "${process.execPath}" "${path.join(ROOT, 'scripts/mock-codex-cli.js')}" "$@"\n`, { mode: 0o755 });
  preferBinary(bin);
  try {
    assert.equal(codex.storeStamp(), null);
    const wal = path.join(process.env.CODEX_HOME, 'state_5.sqlite-wal');
    fs.writeFileSync(wal, 'a');
    const one = codex.storeStamp();
    assert.equal(codex.storeStamp(), one);
    fs.writeFileSync(path.join(process.env.CODEX_HOME, 'logs_2.sqlite'), 'x');
    assert.equal(codex.storeStamp(), one, 'its logs are not its chats');
    fs.appendFileSync(wal, 'b');
    assert.notEqual(codex.storeStamp(), one);

    assert.equal((await codex.listSessions(home)).length, 1);
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim().split('\n').at(-1));
    assert.ok(running(pid), 'up just after an answer');
    await sleep(IDLE * 3);
    assert.ok(!running(pid), 'gone once idle');
  } finally { codex.close(); }
});

await check('the rail lists through what is remembered, and running or deleting a chat says so', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/index.js'), 'utf8');
  assert.match(main, /sessionLists\.list\(row\.id, row\.history, dir\)/);
  assert.match(main, /wrote\(agent\.sessionId\);\n\s+sessionLists\.used\(runs\);/);
  assert.equal(main.match(/sessionLists\.forget\(/g)?.length, 2, 'both ways to delete a chat');
});

fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
