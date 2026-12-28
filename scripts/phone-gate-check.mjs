// What a stranger on the network, a web page and the paired phone itself can
// and cannot do at the phone gate (src/main/mobile-gate.js).
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { connectPhone } from './lib/phone-client.mjs';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { startMobileGate } = require('../src/main/mobile-gate.js');

const TOKEN = 'gate-check-token';
Object.assign(process.env, { CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: '0', CONN_MOBILE_TOKEN: TOKEN });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let passed = 0;
const pass = (what) => { passed += 1; console.log(`PASS ${what}`); };

const project = path.resolve('/tmp/shop');
const read = [];
const turns = [];
const team = { needs: [] };
const moves = [];
const gate = await startMobileGate({
  focused: () => project,
  knownProject: (dir) => dir === project,
  deliverTurn: async (turn) => { turns.push(turn); return { sessionId: 's1' }; },
  teamSnapshot: async () => ({ v: 1, at: Date.now(), needs: team.needs }),
  readTranscript: async (_dir, id) => { read.push(id); return { messages: [] }; },
  deliverDecision: () => true,
  chatModel: async (ask) => { moves.push(ask); return { provider: ask.provider, model: ask.model || 'auto', name: 'Auto' }; },
});
const url = gate.card().lines[0].value;
const { host, port } = new URL(url);

const paired = async (token = TOKEN) => {
  const phone = connectPhone(url, token);
  await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  return phone;
};
const stranger = (headers = {}) => new Promise((resolve) => {
  const ws = new WebSocket(url, { headers });
  const it = { ws, open: false, closed: null };
  it.gone = new Promise((done) => { ws.on('close', (code) => { it.open = false; it.closed = code; done(code); }); });
  ws.on('error', () => {});
  ws.on('unexpected-response', (_q, res) => { it.status = res.statusCode; resolve(it); ws.terminate(); });
  ws.on('open', () => { it.open = true; resolve(it); });
});
let pings = 0;
const answers = async (phone) => {
  const before = phone.frames.filter((f) => f.of === 'ping').length;
  pings += 1;
  phone.send({ op: 'ping' });
  const end = Date.now() + 2000;
  while (phone.frames.filter((f) => f.of === 'ping').length === before) {
    if (Date.now() > end || phone.ws.readyState !== WebSocket.OPEN) return false;
    await wait(10);
  }
  return true;
};

try {
  // ---- A stranger does not cut the phone off ---------------------------------
  const phone = await paired();
  const silent = await stranger();
  await wait(100);
  assert.equal(await answers(phone), true, 'a socket that says nothing took the phone off the link');
  const guess = connectPhone(url, 'a-wrong-token');
  assert.deepEqual(await guess.closed, { code: 4001, reason: 'auth' });
  assert.equal(await answers(phone), true, 'a wrong token took the phone off the link');
  assert.equal(gate.card().paired, true);
  gate.publish('agent:ready', { chat: 'c1', sessionId: 's1' });
  await phone.waitFor((f) => f.op === 'live' && f.channel === 'agent:ready');
  pass('a stranger who connects, silent or with a wrong token, leaves the linked phone alone');

  const next = await paired();
  assert.deepEqual(await phone.closed, { code: 4000, reason: 'replaced' });
  assert.equal(await answers(next), true);
  assert.equal(gate.card().paired, true);
  pass('a phone with the token still takes over from the one before it');

  // ---- Waiting sockets are few and short-lived -------------------------------
  const crowd = await Promise.all(Array.from({ length: 60 }, () => stranger()));
  await wait(100);
  assert.ok(crowd.filter((s) => s.open).length <= 16, `${crowd.filter((s) => s.open).length} strangers are held open`);
  assert.equal(await answers(next), true);
  const again = await paired();
  assert.equal(await answers(again), true);
  pass('a crowd is held to a few sockets, and the phone still gets in through it');

  const began = Date.now();
  await Promise.race([Promise.all([silent, ...crowd].map((s) => s.gone)), wait(15000)]);
  assert.equal(crowd.filter((s) => s.open).length, 0, 'a socket that never authenticates is let go');
  assert.ok(Date.now() - began < 15000);
  assert.equal(await answers(again), true);
  pass('a socket that says nothing is let go, and the phone is not');

  // ---- Web pages -------------------------------------------------------------
  for (const [origin, named] of [
    ['https://evil.example', host], ['null', host], [`http://localhost:${port}`, host],
    // A name made to point at this computer (DNS rebinding).
    [`http://evil.example:${port}`, `evil.example:${port}`],
  ]) {
    const page = await stranger({ origin, host: named });
    assert.equal(page.open, false, `a page from ${origin} reached the gate`);
    assert.equal(page.status, 403);
  }
  // React Native names the address it dialled as the origin (WebSocketModule).
  const app = await stranger({ origin: `http://${host}` });
  assert.equal(app.open, true, 'the phone app is not a page');
  app.ws.close();
  pass('a web page is refused, and the app, which names the address it dialled, is not');

  // ---- Names are names, not paths --------------------------------------------
  const ask = async (frame) => {
    const nonce = `n${Math.random()}`;
    again.send({ ...frame, nonce });
    return again.waitFor((f) => f.nonce === nonce);
  };
  for (const id of ['../other/57826886', '..', '/etc/passwd', 'a\\b', '-flag', 'a\0b', 'x'.repeat(300)]) {
    assert.equal((await ask({ op: 'transcript', project, id, provider: 'claude' })).error, 'bad transcript', JSON.stringify(id));
    assert.equal((await ask({ op: 'send', chat: 'c1', project, text: 'hi', session: id })).error, 'bad send', JSON.stringify(id));
    if (id !== '..' && id !== '-flag') assert.equal((await ask({ op: 'send', chat: `h:claude:${id}`, project, text: 'hi' })).error, 'bad send');
  }
  assert.deepEqual([read, turns], [[], []]);
  for (const id of ['57826886-1f7e-4bd1-9d3c-0a2b6c1d2e3f', 'ses_4f1Zq', '019a6c']) {
    assert.equal((await ask({ op: 'transcript', project, id, provider: 'claude' })).ok, true);
    assert.equal((await ask({ op: 'send', chat: `h:claude:${id}`, project, text: 'hi', session: id })).ok, true);
  }
  pass('a chat is named by its id, and an id that is a path is refused');

  // Off its screen a phone hears how the team stands, not every word.
  await answers(again);
  again.send({ op: 'watch' });
  await again.waitFor((f) => f.of === 'watch');
  const words = () => again.frames.filter((f) => f.op === 'live').length;
  const before = words();
  for (let i = 0; i < 20; i += 1) {
    gate.publish('agent:message', { chat: 'c1', msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'word ' } } } });
  }
  gate.publish('agent:ready', { chat: 'c1', sessionId: 's1' });
  team.needs = [{ id: 'perm:1', title: 'Wants to run npm test' }];
  await gate.pushTeam();
  await again.waitFor((f) => f.op === 'team' && f.team.needs.length === 1);
  await wait(200);
  assert.equal(words(), before);
  assert.equal(await answers(again), true);
  pass('a phone off its screen gets the team view and none of the chats');
  // ---- A chat's model ---------------------------------------------------------
  const model = { op: 'chatModel', chat: 'h:copilot:s1', session: 's1', provider: 'copilot' };
  assert.deepEqual([(await ask(model)).model, (await ask({ ...model, model: 'gpt-6.2-sol' })).model], ['auto', 'gpt-6.2-sol']);
  assert.deepEqual(moves.map((m) => m.model), [null, 'gpt-6.2-sol']);
  for (const bad of [{ provider: 'nobody' }, { session: '../x' }, { chat: 'a/b' }, { model: '' }, { model: 'x'.repeat(201) }, { model: 7 }, { mode: 'bypass' }]) {
    assert.equal((await ask({ ...model, ...bad })).error, 'bad chatModel', JSON.stringify(bad));
  }
  assert.equal(moves.length, 2);
  pass("a chat's model is asked for and moved by name, and nothing else is taken with it");

  // An app from before the seal sends its token in the clear, where anyone may
  // have read it. That token opens nothing after, a link made with it included.
  const old = await stranger();
  old.ws.send(JSON.stringify({ op: 'auth', token: TOKEN }));
  assert.equal(await old.gone, 4003);
  assert.equal((await again.closed).code, 4001);
  assert.equal((await connectPhone(url, TOKEN).closed).code, 4001);
  assert.equal(await answers(await paired(gate.card().lines[1].value)), true);
  pass('a token sent in the clear ends the link made with it');
} finally {
  gate.stop();
}
console.log(`${passed} checks passed`);
process.exit(0);
