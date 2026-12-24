// A real phone link through a Conn server that is already running, wherever it
// runs: node scripts/conn-server-live-repro.mjs <origin> [--key <key>] [--idle <seconds>]
// It pairs a stand-in phone with a throwaway gate, so it touches nobody's
// pairing. --idle leaves the link quiet that long and then uses it again.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { connectPhone } from './lib/phone-client.mjs';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { startMobileGate } = require('../src/main/mobile-gate.js');
const { pairingFile } = require('../src/main/phone-pairing.js');
const { createConnServer } = require('../src/main/conn-server.js');
const { decodeTicket } = require('../src/shared/phone-ticket.js');
const { MAX_FRAME_BYTES } = require('../src/shared/phone-wire.js');

const [origin, ...rest] = process.argv.slice(2);
const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : '');
const key = option('--key');
const idle = Number(option('--idle')) || 0;
const ws = origin.replace(/^http/, 'ws');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (test, what, ms = 15_000) => {
  for (const end = Date.now() + ms; ; await wait(50)) {
    const got = test();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
};
const pass = (what) => console.log(`PASS ${what}`);

process.env.CONN_MOBILE_HOST = '127.0.0.1';
process.env.CONN_MOBILE_PORT = '0';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-server-live-'));
const turns = [];
const gate = await startMobileGate({
  store: pairingFile(path.join(dir, 'phone-link.json')),
  focused: () => '/tmp/shop', knownProject: () => true,
  deliverTurn: async (turn) => { turns.push(turn); return { sessionId: 's1' }; }, deliverDecision: () => true,
});
const states = [];
const watch = setInterval(() => { const { away } = gate.card(); if (states.at(-1) !== away) states.push(away); }, 100);
const closeOf = (at, say, headers) => new Promise((resolve) => {
  const socket = new WebSocket(`${ws}${at}`, { headers });
  socket.on('error', () => {});
  socket.on('open', () => { if (say !== undefined) socket.send(say); });
  socket.on('close', resolve);
});
const ask = async (phone, chat, text) => {
  phone.send({ op: 'send', chat, text, project: '/tmp/shop', nonce: chat });
  assert.equal((await phone.waitFor((f) => f.of === 'send' && f.chat === chat)).ok, true);
  assert.equal(turns.at(-1).text, text);
};

try {
  assert.deepEqual(await (await fetch(`${origin}/health`)).json(), { ok: true });
  assert.equal((await fetch(`${origin}/nowhere`)).status, 404);
  const status = await createConnServer({ settings: () => ({ url: origin, key, away: false }) }).status();
  assert.equal(status.error, null);
  pass(`it answers, and signs in to: ${status.connect.join(', ') || 'nothing yet'}`);
  if (status.connect.includes('google')) {
    const res = await fetch(`${origin}/v1/connect/google/token`, { method: 'POST', headers: key ? { 'x-conn-key': key } : {}, body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'not-a-token' }) });
    // Google checks the client before the token: a wrong secret is invalid_client.
    assert.equal((await res.json()).error, 'invalid_grant');
    pass('Google accepts the client ID and secret');
  }

  gate.reach({ origin, key });
  await until(() => gate.card().away === 'ready', 'the server to take the computer');
  const { relay, token } = decodeTicket(gate.card().ticket);
  const phone = connectPhone(relay, token);
  await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  await ask(phone, 'k1', 'naïve 日本語 🙂');
  await ask(phone, 'k2', 'x'.repeat(MAX_FRAME_BYTES - 1000));
  assert.ok(phone.wire.some((w) => w.text.includes('"sealed"')));
  pass('a phone links through it and a full-size message gets there');

  const again = connectPhone(relay, token);
  await again.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  assert.equal((await phone.closed).code, 4000);
  pass('a second dial takes the place of the first');

  if (idle) {
    await wait(idle * 1000);
    await ask(again, 'k3', 'still here');
    assert.deepEqual(states.filter((s) => s === 'down'), [], 'the computer was never dropped');
    pass(`the link still works after ${idle} quiet seconds`);
  }

  const thief = connectPhone(relay, 'not-the-token');
  assert.equal((await thief.closed).code, 4001);
  const junk = randomBytes(32).toString('hex');
  const room = createHash('sha256').update(junk).digest('hex');
  assert.equal(await closeOf(`/v1/phone/${room}`), 4404);
  assert.equal(await closeOf(`/v1/host/${room}`, 'junk'), 4400);
  assert.equal(await closeOf(`/v1/host/${room}`, JSON.stringify({ op: 'host', secret: '0'.repeat(64) })), 4400);
  assert.equal(await closeOf(`/v1/accept/${room}`, JSON.stringify({ op: 'accept', secret: junk, id: 'x' })), 4404);
  assert.equal(await closeOf(`/v1/host/${room}`, undefined, { origin: 'https://evil.example' }), 1006);
  assert.equal(await closeOf('/v1/host'), 1006);
  pass('strangers, junk and web pages are turned away');

  const last = connectPhone(relay, token);
  await last.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  gate.reach(null);
  await last.closed;
  await wait(500);
  assert.equal((await connectPhone(relay, token).closed).code, 4404);
  pass('turning it off closes the way in');
} finally {
  clearInterval(watch);
  gate.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
