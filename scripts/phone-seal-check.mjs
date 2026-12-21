// The sealed phone link (docs/plans/phone/protocol.md, "Sealing"): the seal
// itself, then the gate as a phone on the network sees it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPhone, seal } from './lib/phone-client.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { WebSocket } = require('ws');
const { startMobileGate } = require(join(root, 'src/main/mobile-gate.js'));
const { decodeTicket } = require(join(root, 'src/shared/phone-ticket.js'));
const { MAX_FRAME_BYTES } = require(join(root, 'src/shared/phone-wire.js'));

const { makeHello, answerHello, acceptAuth, makeLink, linkKey, toBase64, fromBase64 } = seal;

function flip(wire, at = 40) {
  const box = fromBase64(wire.c);
  box[at % box.length] ^= 1;
  return { ...wire, c: toBase64(box) };
}

// Base64 both ways, every tail length, and garbage refused.
for (let len = 0; len < 70; len += 1) {
  const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + len) & 255);
  const text = toBase64(bytes);
  assert.equal(text, Buffer.from(bytes).toString('base64'));
  assert.deepEqual(fromBase64(text), bytes);
}
for (const bad of ['abc', 'ab!=', 'é===', 'a===', null, 7]) assert.equal(fromBase64(bad), null, String(bad));

// Round trip: the phone answers a hello, the desktop accepts it, and frames
// open both ways in order, text outside ASCII included.
const token = 'f3a9c1d0e2b47a6c8d9e0f1a2b3c4d5e6f708192a3b4c5d6';
const hello = makeHello();
assert.equal(hello.op, 'hello');
assert.equal(hello.v, 2);
assert.equal(fromBase64(hello.n).length, 24);
const answer = answerHello(token, hello);
assert.ok(answer);
assert.equal(JSON.stringify(answer.auth).includes(token), false);
const desk = acceptAuth(token, hello, answer.auth);
assert.ok(desk, 'the desktop opens the phone\'s auth');
const phone = answer.link;
const words = { op: 'send', chat: 'k1', text: 'Ship the coupon fix — naïve 日本語 🙂', nonce: 'n1' };
assert.deepEqual(desk.open(phone.seal(words)), words);
assert.deepEqual(phone.open(desk.seal({ op: 'ack', of: 'auth' })), { op: 'ack', of: 'auth' });
assert.deepEqual(phone.open(desk.seal({ op: 'team', team: { v: 1 } })), { op: 'team', team: { v: 1 } });
assert.deepEqual(desk.open(phone.sealText('{"op":"projects","nonce":"p1"}')), { op: 'projects', nonce: 'p1' });

// Each connection has its own key: the same token under another hello, or
// another first nonce, gives another key.
const other = makeHello();
const a = fromBase64(hello.n);
const b = fromBase64(other.n);
const first = fromBase64(answer.auth.n);
assert.notDeepEqual(linkKey(token, a, first), linkKey(token, b, first));
assert.notDeepEqual(linkKey(token, a, first), linkKey(token, a, fromBase64(makeHello().n)));
assert.deepEqual(linkKey(token, a, first), linkKey(token, a, first));

// Wrong key: a phone with another token is refused, and so is a frame sealed
// for one connection when it arrives on another.
assert.equal(acceptAuth('another-token', hello, answer.auth), null);
assert.equal(acceptAuth(token, other, answer.auth), null, 'an auth from another connection does not open');
const strange = makeLink(linkKey('another-token', a, first));
assert.equal(desk.open(strange.seal({ op: 'projects', nonce: 'p2' })), null);

// Tampered byte: any flipped bit in the box, or a changed nonce, fails.
{
  const h = makeHello();
  const ans = answerHello(token, h);
  const link = acceptAuth(token, h, ans.auth);
  const good = ans.link.seal({ op: 'snapshot', nonce: 's1' });
  for (const at of [0, 5, 16, 40, fromBase64(good.c).length - 1]) {
    assert.equal(makeLinkCopy(token, h, ans.auth).open(flip(good, at)), null, `flip at ${at}`);
  }
  const nonce = fromBase64(good.n);
  nonce[0] ^= 1;
  assert.equal(makeLinkCopy(token, h, ans.auth).open({ ...good, n: toBase64(nonce) }), null);
  assert.equal(link.open({ ...good, extra: 1 }), null, 'extra keys');
  assert.equal(link.open({ ...good, n: good.n.slice(4) }), null, 'short nonce');
  assert.deepEqual(link.open(good), { op: 'snapshot', nonce: 's1' }, 'the untouched frame still opens');
}

// A fresh desktop link that has opened the auth, to try one frame against.
function makeLinkCopy(tok, h, auth) {
  return acceptAuth(tok, h, auth);
}

// Replayed frame: the same frame twice, or frames out of order, are refused.
{
  const h = makeHello();
  const ans = answerHello(token, h);
  const link = acceptAuth(token, h, ans.auth);
  const one = ans.link.seal({ op: 'snapshot', nonce: 'a' });
  const two = ans.link.seal({ op: 'snapshot', nonce: 'b' });
  assert.ok(link.open(one));
  assert.equal(link.open(one), null, 'replay of the frame just opened');
  const h2 = makeHello();
  const ans2 = answerHello(token, h2);
  const link2 = acceptAuth(token, h2, ans2.auth);
  const x = ans2.link.seal({ op: 'snapshot', nonce: 'x' });
  const y = ans2.link.seal({ op: 'snapshot', nonce: 'y' });
  assert.equal(link2.open(y), null, 'a frame from the future');
  assert.ok(link2.open(x));
  assert.ok(link2.open(y));
  assert.equal(link.open(y), null, 'a frame from another connection');
  assert.ok(link.open(two));
}

// Nonces never repeat, on the desktop's source and on the phone's fallback,
// which runs where there is no crypto.getRandomValues (React Native).
{
  const seen = new Set();
  const link = makeLink(linkKey(token, a, first));
  for (let i = 0; i < 2000; i += 1) seen.add(link.seal({ op: 'x' }).n);
  assert.equal(seen.size, 2000);
  const script = `
    delete globalThis.crypto;
    const seal = require(${JSON.stringify(join(root, 'src/shared/phone-seal.js'))});
    const hello = { op: 'hello', v: 2, n: Buffer.alloc(24, 7).toString('base64') };
    const seen = new Set();
    let link;
    for (let i = 0; i < 5000; i += 1) {
      const ans = seal.answerHello('t', hello);
      seen.add(ans.auth.n);
      link = ans.link;
    }
    for (let i = 0; i < 5000; i += 1) seen.add(link.seal({ op: 'x' }).n);
    process.stdout.write(String(seen.size) + ' ' + (typeof globalThis.crypto));
  `;
  const out = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.equal(out, '10000 undefined', 'fallback nonces are unique');
}

// Perf: a full-size frame seals and opens in under 50 ms, against the same
// frame sent as plain JSON (the version 1 path).
{
  const text = 'x'.repeat(MAX_FRAME_BYTES - 100);
  const frame = { op: 'send', chat: 'k', text, nonce: 'big' };
  const median = (list) => [...list].sort((x, y) => x - y)[list.length >> 1];
  const key = linkKey(token, a, first);
  const from = makeLink(key);
  const to = makeLink(key);
  const sealed = [];
  const plain = [];
  for (let i = 0; i < 9; i += 1) {
    let t = performance.now();
    const wire = JSON.stringify(from.seal(frame));
    const opened = to.open(JSON.parse(wire));
    sealed.push(performance.now() - t);
    assert.equal(opened.text.length, text.length);
    assert.ok(wire.length <= seal.MAX_SEALED_BYTES, `${wire.length} > ${seal.MAX_SEALED_BYTES}`);
    t = performance.now();
    assert.equal(JSON.parse(JSON.stringify(frame)).text.length, text.length);
    plain.push(performance.now() - t);
  }
  const ms = median(sealed);
  console.log(`perf: 1 MB frame sealed+opened, median of 9: ${ms.toFixed(1)} ms (plain JSON ${median(plain).toFixed(1)} ms)`);
  assert.ok(ms < 50, `sealing a 1 MB frame took ${ms} ms`);
}

// The gate, as a phone and a stranger on the network see it.
process.env.CONN_MOBILE_HOST = '127.0.0.1';
process.env.CONN_MOBILE_PORT = '0';
process.env.CONN_MOBILE_TOKEN = token;
const turns = [];
// The tokens on each card the gate pushed to the window.
const pushed = [];
const gate = await startMobileGate({
  focused: () => '/tmp/conn-seal/folder',
  knownProject: () => true,
  deliverTurn: async (turn) => {
    turns.push(turn);
    return { sessionId: 'sess-1' };
  },
  deliverDecision: () => true,
  listChats: async () => ({ folder: 'folder', chats: [] }),
  listProjects: async () => ({ folders: [] }),
  readTranscript: async () => ({ messages: [] }),
  teamSnapshot: async () => ({ v: 1, at: Date.now(), teammates: [{ id: 'tm_1', name: 'Builder' }] }),
  onLink: () => pushed.push(decodeTicket(gate.card().ticket).token),
});
const url = decodeTicket(gate.card().ticket).url;

try {
  // A phone with the right token gets the ack, the ticket and the team, and
  // its message arrives; nothing on the wire carries the token or the words.
  const good = connectPhone(url, token);
  await good.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  await good.waitFor((f) => f.op === 'team');
  const ticket = await good.waitFor((f) => f.op === 'ticket');
  assert.equal(decodeTicket(ticket.ticket).token, token);
  const secret = 'Ship the coupon fix before Friday';
  good.send({ op: 'send', chat: 'phone-k1', project: '/tmp/conn-seal/folder', text: secret, nonce: 'n1' });
  const ack = await good.waitFor((f) => f.of === 'send' && f.nonce === 'n1');
  assert.equal(ack.ok, true);
  assert.equal(turns.at(-1).text, secret);
  // A frame just under the limit still fits on the wire once sealed.
  good.send({ op: 'send', chat: 'phone-k2', project: '/tmp/conn-seal/folder', text: 'y'.repeat(MAX_FRAME_BYTES - 200), nonce: 'n2' });
  await good.waitFor((f) => f.of === 'send' && f.nonce === 'n2' && f.ok === true);
  const bytes = good.wire.map((w) => w.text).join('\n');
  assert.equal(bytes.includes(token), false, 'the token crossed the wire');
  assert.equal(bytes.includes(secret), false, 'the message crossed the wire in clear');
  assert.equal(bytes.includes('Builder'), false, 'the team crossed the wire in clear');
  assert.ok(good.wire.slice(1).every((w) => JSON.parse(w.text).op === 'sealed'), 'every frame after hello is sealed');
  assert.equal(JSON.parse(good.wire[0].text).op, 'hello');

  // Replayed frame on the live link: the gate closes it.
  const replay = good.wire.filter((w) => w.from === 'phone').at(-1).text;
  good.sendRaw(replay);
  assert.deepEqual(await good.closed, { code: 4001, reason: 'auth' });

  // A recorded auth replayed on a new connection does not open there.
  const recordedAuth = good.wire.find((w) => w.from === 'phone').text;
  const thief = connectPhone(url, token, { auth: false });
  await thief.waitFor((f) => f.op === 'hello');
  thief.sendRaw(recordedAuth);
  await thief.waitFor((f) => f.op === 'reject' && f.reason === 'auth');
  assert.deepEqual(await thief.closed, { code: 4001, reason: 'auth' });

  // Wrong token.
  const wrong = connectPhone(url, 'not-the-token');
  await wrong.waitFor((f) => f.op === 'reject');
  assert.deepEqual(await wrong.closed, { code: 4001, reason: 'auth' });

  // Tampered byte on the live link.
  const tamper = connectPhone(url, token);
  await tamper.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  tamper.sendRaw(JSON.stringify(flip(tamper.link.seal({ op: 'snapshot', nonce: 's1' }))));
  assert.deepEqual(await tamper.closed, { code: 4001, reason: 'auth' });

  // A clear frame after the hello, once linked, is refused too.
  const clear = connectPhone(url, token);
  await clear.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  clear.sendRaw(JSON.stringify({ op: 'snapshot', nonce: 's1' }));
  assert.deepEqual(await clear.closed, { code: 4001, reason: 'auth' });

  // Old client: a 0.2.0 app sends its token in clear and gets 4003 upgrade,
  // with no answer in the clear.
  async function oldApp(sent) {
    const old = new WebSocket(url);
    const heard = [];
    old.on('message', (data) => heard.push(JSON.parse(data.toString())));
    const closed = new Promise((resolve) => old.on('close', (code, reason) => resolve({ code, reason: reason.toString() })));
    await new Promise((resolve) => old.once('open', resolve));
    old.send(JSON.stringify({ op: 'auth', token: sent }));
    assert.deepEqual(await closed, { code: 4003, reason: 'upgrade' });
    assert.deepEqual(heard.map((f) => f.op), ['hello']);
  }
  const cardToken = () => decodeTicket(gate.card().ticket).token;

  // A clear token that is not the current one changes nothing.
  await oldApp('not-the-token');
  await oldApp(token.slice(0, -1));
  assert.equal(cardToken(), token, 'a wrong clear token rotated the token');
  assert.ok(pushed.every((t) => t === token), 'a wrong clear token pushed a new card');

  // The current token in clear: the gate rotates it at once and pushes the
  // new card to the window.
  await oldApp(token);
  const rotated = cardToken();
  assert.notEqual(rotated, token, 'the token sent in clear is still the token');
  assert.match(rotated, /^[0-9a-f]{48}$/);
  assert.equal(pushed.at(-1), rotated, 'the window was not pushed the new card');

  // The token that crossed the wire no longer pairs with v2; the new one does.
  const copied = connectPhone(url, token);
  await copied.waitFor((f) => f.op === 'reject' && f.reason === 'auth');
  assert.deepEqual(await copied.closed, { code: 4001, reason: 'auth' });
  const fresh = connectPhone(url, rotated);
  const freshTicket = await fresh.waitFor((f) => f.op === 'ticket');
  assert.equal(decodeTicket(freshTicket.ticket).token, rotated);

  // The old token sent in clear again is no longer current: nothing changes.
  await oldApp(token);
  assert.equal(cardToken(), rotated);
  assert.ok(pushed.every((t) => t === token || t === rotated));
} finally {
  gate.stop();
}

console.log('phone-seal-check ok');
