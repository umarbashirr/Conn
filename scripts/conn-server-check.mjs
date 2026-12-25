// The Conn server (server/): a phone that cannot reach the computer comes in
// through the relay with the same seal, the server sees nothing it could
// read, a pairing outlives a restart, and a provider's secret never leaves.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { connectPhone } from './lib/phone-client.mjs';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { startServer } = require('../server/index.js');
const { startMobileGate } = require('../src/main/mobile-gate.js');
const { pairingFile } = require('../src/main/phone-pairing.js');
const { parseAddress, createConnServer } = require('../src/main/conn-server.js');
const { decodeTicket } = require('../src/shared/phone-ticket.js');
const { MAX_FRAME_BYTES } = require('../src/shared/phone-wire.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-server-check-'));
const freePort = () => new Promise((resolve) => {
  const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
Object.assign(process.env, { CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: String(await freePort()) });
delete process.env.CONN_MOBILE_TOKEN;

const until = async (test, what, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = await test();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
};
let passed = 0;
const pass = (what) => { passed += 1; console.log(`PASS ${what}`); };

const store = pairingFile(path.join(dir, 'phone-link.json'));
const turns = [];
const startGate = () => startMobileGate({
  store,
  focused: () => '/tmp/shop',
  knownProject: () => true,
  deliverTurn: async (turn) => { turns.push(turn); return { sessionId: 's1' }; },
  deliverDecision: () => true,
});
const closers = [];

try {
  // ---- The relay -----------------------------------------------------------
  const serverPort = await freePort();
  let server = await startServer({ port: serverPort, host: '127.0.0.1', key: 'k-right' });
  closers.push(() => server.stop());
  const origin = `http://127.0.0.1:${serverPort}`;
  let gate = await startGate();
  closers.push(() => gate.stop());

  assert.equal(decodeTicket(gate.card().ticket).relay, undefined);
  assert.equal(gate.card().away, null);
  pass('with no server the pairing code is the one older apps read');

  gate.reach({ origin, key: 'k-wrong' });
  await until(() => gate.card().away === 'refused', 'the wrong key to be refused');
  gate.reach({ origin, key: 'k-right' });
  await until(() => gate.card().away === 'ready', 'the relay');
  const first = decodeTicket(gate.card().ticket);
  assert.match(first.relay, /^ws:\/\/127\.0\.0\.1:\d+\/v1\/phone\/[0-9a-f]{64}$/);
  pass('the server takes the computer with its key and refuses another');

  const secret = store.read().secret;
  assert.ok(!gate.card().ticket.includes(secret), 'the code names the room, not the secret that owns it');

  const phone = connectPhone(first.relay, first.token);
  await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  assert.equal(gate.card().paired, true);
  const pushed = await phone.waitFor((f) => f.op === 'ticket');
  assert.equal(decodeTicket(pushed.ticket).relay, undefined, 'an older app still reads the pushed ticket');
  assert.equal((await phone.waitFor((f) => f.op === 'away')).relay, first.relay);
  const words = 'Ship the coupon fix, naïve 日本語 🙂';
  phone.send({ op: 'send', chat: 'k1', text: words, project: '/tmp/shop', nonce: 'n1' });
  assert.equal((await phone.waitFor((f) => f.of === 'send')).ok, true);
  assert.equal(turns.at(-1).text, words);
  const crossed = phone.wire.map((w) => w.text).join('\n');
  for (const hidden of [words, 'coupon', first.token, '/tmp/shop']) assert.ok(!crossed.includes(hidden), `${hidden} crossed in the clear`);
  assert.ok(crossed.includes('"sealed"'));
  pass('a phone sends a message through the relay and the relay sees only sealed frames');

  const big = 'x'.repeat(MAX_FRAME_BYTES - 1000);
  phone.send({ op: 'send', chat: 'k2', text: big, project: '/tmp/shop', nonce: 'n2' });
  assert.equal((await phone.waitFor((f) => f.of === 'send' && f.chat === 'k2')).ok, true);
  assert.equal(turns.at(-1).text.length, big.length);
  pass('a full-size frame fits through');

  const thief = connectPhone(first.relay, 'not-the-token');
  assert.deepEqual(await thief.closed, { code: 4001, reason: 'auth' });
  phone.send({ op: 'ping' });
  await phone.waitFor((f) => f.of === 'ping');
  const lost = connectPhone(first.relay.replace(/[0-9a-f]{64}$/, 'a'.repeat(64)), first.token);
  assert.equal((await lost.closed).code, 4404);
  pass('the wrong token is refused by the computer, an unknown room by the server');

  // ---- Restarts ------------------------------------------------------------
  gate.stop();
  gate = await startGate();
  gate.reach({ origin, key: 'k-right' });
  await until(() => gate.card().away === 'ready', 'the relay after a restart');
  assert.deepEqual(decodeTicket(gate.card().ticket), first, 'the same code after a restart');
  const back = connectPhone(first.relay, first.token);
  await back.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  assert.equal(fs.statSync(path.join(dir, 'phone-link.json')).mode & 0o777, 0o600);
  pass('the phone comes back after Conn restarts, with no second scan');

  await server.stop();
  await back.closed;
  await until(() => gate.card().away === 'down', 'the lost server');
  server = await startServer({ port: serverPort, host: '127.0.0.1', key: 'k-right' });
  await until(() => gate.card().away === 'ready', 'the computer to come back to the server');
  pass('the computer returns by itself when the server restarts');

  // The usual port is taken, so it gets one from the system.
  process.env.CONN_MOBILE_PORT = '0';
  const second = await startGate();
  closers.push(() => second.stop());
  assert.notEqual(decodeTicket(second.card().ticket).token, first.token);
  second.renew();
  assert.equal(store.read().token, first.token, 'a second Conn leaves the kept pairing alone');
  pass('a second Conn at the same time has a pairing of its own');

  const linked = connectPhone(first.relay, first.token);
  await linked.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  gate.renew();
  assert.equal((await linked.closed).code, 4001);
  await until(() => gate.card().away === 'ready', 'the new room');
  const next = decodeTicket(gate.card().ticket);
  assert.notEqual(next.token, first.token);
  assert.notEqual(next.relay, first.relay);
  assert.equal((await connectPhone(first.relay, first.token).closed).code, 4404, 'the old room is gone');
  assert.equal(store.read().token, next.token);
  pass('unpair changes the token and the room, and an unpaired phone finds nothing');

  const far = connectPhone(next.relay, next.token);
  await far.waitFor((f) => f.op === 'away');
  gate.reach(null);
  assert.equal((await far.closed).code, 4000);
  assert.equal(far.frames.findLast((f) => f.op === 'away').relay, null, 'the phone is told before it is let go');
  assert.equal(gate.card().away, null);
  const near = connectPhone(next.url, next.token);
  await near.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  gate.reach({ origin, key: 'k-right' });
  await until(() => gate.card().away === 'ready', 'the relay again');
  gate.reach(null);
  near.send({ op: 'ping' });
  await near.waitFor((f) => f.of === 'ping');
  const room = next.relay.slice(-64);
  await until(async () => (await connectPhone(`ws://127.0.0.1:${serverPort}/v1/phone/${room}`, next.token).closed).code === 4404, 'the room to close');
  pass('turning it off closes the way in and leaves a phone on the Wi-Fi alone');

  // ---- Strangers -----------------------------------------------------------
  const closeOf = (at, say) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${serverPort}${at}`);
    ws.on('error', () => {});
    ws.on('open', () => { if (say !== undefined) ws.send(say); });
    ws.on('close', resolve);
  });
  assert.equal(await closeOf(`/v1/host/${room}`, 'junk'), 4400);
  assert.equal(await closeOf(`/v1/host/${room}`, '{"op":"host","secret":"short"}'), 4400);
  assert.equal(await closeOf(`/v1/host/${room}`, JSON.stringify({ op: 'host', secret: 'b'.repeat(64), key: 'k-right' })), 4400, 'a secret opens only its own room');
  assert.equal(await closeOf(`/v1/accept/${createHash('sha256').update(secret).digest('hex')}`, JSON.stringify({ op: 'accept', secret, id: 'x' })), 4404);
  assert.equal(await closeOf('/nowhere'), 1006);
  const raw = (line) => new Promise((resolve) => {
    const req = http.request({ port: serverPort, host: '127.0.0.1', path: line }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end();
  });
  assert.equal(await raw('//'), 404);
  assert.equal(await raw('/health'), 200);
  pass('junk is turned away and the server stays up');

  // ---- Sign-ins ------------------------------------------------------------
  const asked = [];
  const provider = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      asked.push(form);
      if (req.url === '/github') {
        // The way GitHub does it: a form unless asked for JSON, and 200 either way.
        assert.equal(req.headers.accept, 'application/json');
        res.writeHead(200).end(JSON.stringify({ error: { stale: 'bad_refresh_token', spent: 'bad_verification_code' }[form.refresh_token || form.code] || 'redirect_uri_mismatch' }));
        return;
      }
      res.writeHead(form.refresh_token === 'gone' ? 400 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(form.refresh_token === 'gone' ? { error: 'invalid_grant' } : { access_token: 'at-1', expires_in: 3600 }));
    });
  });
  await new Promise((r) => { provider.listen(0, '127.0.0.1', r); });
  closers.push(() => provider.close());
  const providerAt = `http://127.0.0.1:${provider.address().port}`;
  const signer = await startServer({
    port: 0, host: '127.0.0.1', key: 'k-right', tokensPerMinute: 12,
    clients: { google: { clientId: 'cid', clientSecret: 'very-secret' }, github: { clientId: 'ghid', clientSecret: 'gh-secret' } },
    providers: {
      google: { authorize: 'https://accounts.example/auth', token: `${providerAt}/token` },
      github: { authorize: 'https://github.example/authorize', token: `${providerAt}/github` },
    },
  });
  closers.push(() => signer.stop());
  const using = (key) => createConnServer({ settings: () => ({ url: `http://127.0.0.1:${signer.port}`, key, away: false }) });
  const conn = using('k-right');
  assert.deepEqual(await conn.offers(), {
    google: { clientId: 'cid', authorize: 'https://accounts.example/auth' },
    github: { clientId: 'ghid', authorize: 'https://github.example/authorize' },
  });
  assert.match((await using('nope').status()).error, /did not accept the key/);
  const code = { grant_type: 'authorization_code', code: 'c-1', code_verifier: 'v'.repeat(43), redirect_uri: 'http://127.0.0.1:5000/oauth' };
  const traded = await conn.trade('google', code);
  assert.deepEqual(traded, { status: 200, body: { access_token: 'at-1', expires_in: 3600 } });
  assert.deepEqual(asked.at(-1), { ...code, client_id: 'cid', client_secret: 'very-secret' });
  assert.deepEqual(await conn.trade('google', { grant_type: 'refresh_token', refresh_token: 'gone' }), { status: 400, body: { error: 'invalid_grant' } });
  const before = asked.length;
  for (const bad of [
    { ...code, redirect_uri: 'https://evil.example/oauth' },
    { ...code, client_id: 'other' },
    { grant_type: 'password', username: 'a' },
    { grant_type: 'constructor' },
  ]) assert.equal((await conn.trade('google', bad)).status, 400);
  assert.equal((await conn.trade('nobody', code)).status, 404);
  assert.equal(asked.length, before, 'nothing refused reached the provider');
  pass('the server adds the secret to a sign-in and refuses anything else');

  for (const [body, error] of [
    [{ grant_type: 'refresh_token', refresh_token: 'stale' }, 'invalid_grant'],
    [{ ...code, code: 'spent' }, 'invalid_grant'],
    [code, 'redirect_uri_mismatch'],
  ]) assert.deepEqual(await conn.trade('github', body), { status: 400, body: { error } });
  pass('a sign-in GitHub turns down with a 200 is still turned down');

  let last;
  for (let i = 0; i < 13; i += 1) last = await conn.trade('google', { grant_type: 'refresh_token', refresh_token: 'r' });
  assert.equal(last.status, 429);
  pass('one address asks only so often');

  // ---- Addresses -----------------------------------------------------------
  assert.equal(parseAddress('conn.example.com').origin, 'https://conn.example.com');
  assert.equal(parseAddress('').origin, null);
  assert.equal(parseAddress('http://localhost:8787').origin, 'http://localhost:8787');
  for (const bad of ['http://conn.example.com', 'https://a:b@conn.example.com', 'https://conn.example.com/x', 'ftp://x', 'https://']) {
    assert.ok(parseAddress(bad).error, bad);
  }
  pass('an address is https, or this computer');
} finally {
  for (const close of closers.reverse()) await close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
