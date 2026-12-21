// Live proof of the sealed phone link against a running Conn, booted with
// the gate on loopback only and the local Claude stand-in answering:
//
//   CONN_MOBILE_HOST=127.0.0.1 CONN_MOBILE_PORT=0 \
//     node .claude/skills/verify/drive.mjs boot --xvfb --claude
//   node scripts/phone-link-live.mjs --session /tmp/conn-verify-XXXX
//
// A node client plays the phone. It pairs from the ticket the app's own
// Phone card shows, reads the team, and sends a message into a new chat in
// the app's folder. All its bytes go through a TCP relay that keeps a copy;
// the copy, raw and with WebSocket framing taken off, must hold neither the
// token nor the message.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPhone } from './lib/phone-client.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { decodeTicket } = require(join(root, 'src/shared/phone-ticket.js'));

const at = process.argv.indexOf('--session');
const session = at > 0 ? process.argv[at + 1] : null;
if (!session) throw new Error('pass --session <path> from drive.mjs boot');

function app(expression, where = []) {
  return execFileSync(process.execPath, [
    join(root, '.claude/skills/verify/drive.mjs'), 'js', ...where, '--session', session, expression,
  ], { encoding: 'utf8' }).trim();
}

async function until(label, test, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = await test();
    if (hit) return hit;
    await new Promise((settle) => setTimeout(settle, 250));
  }
  throw new Error(`timed out: ${label}`);
}

// The payloads of every WebSocket frame in one direction of a capture, past
// the HTTP upgrade, with the client's masking undone. Only what this link
// sends: unfragmented text, close and control frames.
function payloads(bytes) {
  const out = [];
  const head = bytes.indexOf('\r\n\r\n');
  assert.ok(head > 0, 'the capture starts with the HTTP upgrade');
  let i = head + 4;
  while (i + 2 <= bytes.length) {
    const op = bytes[i] & 0x0f;
    const masked = (bytes[i + 1] & 0x80) !== 0;
    let len = bytes[i + 1] & 0x7f;
    let p = i + 2;
    if (len === 126) {
      len = bytes.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      len = Number(bytes.readBigUInt64BE(p));
      p += 8;
    }
    const mask = masked ? bytes.subarray(p, p + 4) : null;
    if (masked) p += 4;
    if (p + len > bytes.length) break;
    const body = Buffer.from(bytes.subarray(p, p + len));
    if (mask) for (let k = 0; k < body.length; k += 1) body[k] ^= mask[k % 4];
    out.push({ op, text: body.toString('utf8') });
    i = p + len;
  }
  return out;
}

const card = JSON.parse(app('window.conn.phone.card().then((c) => JSON.stringify(c))'));
assert.equal(card.status, 'ready', card.note);
const ticket = decodeTicket(card.ticket);
assert.ok(ticket, 'the Phone card holds a ticket');
const gate = new URL(ticket.url);
assert.equal(gate.hostname, '127.0.0.1', 'boot with CONN_MOBILE_HOST=127.0.0.1 so the gate stays on loopback');

// The relay the phone dials instead of the gate.
const capture = { up: [], down: [] };
const relay = net.createServer((phone) => {
  const desk = net.connect(Number(gate.port), gate.hostname);
  phone.on('data', (chunk) => { capture.up.push(chunk); desk.write(chunk); });
  desk.on('data', (chunk) => { capture.down.push(chunk); phone.write(chunk); });
  phone.on('close', () => desk.destroy());
  desk.on('close', () => phone.destroy());
  phone.on('error', () => {});
  desk.on('error', () => {});
});
await new Promise((ready) => relay.listen(0, '127.0.0.1', ready));
const via = `ws://127.0.0.1:${relay.address().port}`;

const secret = `Sealed hello from the phone ${Date.now().toString(36)}`;
const chat = `phone-live-${Date.now().toString(36)}`;
const phone = connectPhone(via, ticket.token);
try {
  await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  const team = await phone.waitFor((f) => f.op === 'team');
  assert.equal(team.team.v, 1);
  console.log(`team: ${team.team.teammates.length} teammates, ${team.team.projects.length} projects`);
  const pushed = await phone.waitFor((f) => f.op === 'ticket');
  assert.equal(decodeTicket(pushed.ticket).token, ticket.token);

  phone.send({ op: 'send', chat, project: ticket.project, text: secret, nonce: 'live-1' });
  const ack = await phone.waitFor((f) => f.of === 'send' && f.nonce === 'live-1', 20000);
  assert.equal(ack.ok, true, JSON.stringify(ack));

  // The message lands in a chat in the app: its first line titles the new
  // chat in the folder's list, which the Projects rail button shows.
  execFileSync(process.execPath, [
    join(root, '.claude/skills/verify/drive.mjs'), 'click', 'Projects', '--session', session,
  ]);
  await until('the message in the app', () => {
    const text = app('document.body.innerText');
    return text.includes(secret);
  });
  console.log('app: the message shows in the window');
} finally {
  await phone.close();
  relay.close();
}

const up = Buffer.concat(capture.up);
const down = Buffer.concat(capture.down);
const frames = [...payloads(up), ...payloads(down)].filter((f) => f.op === 1);
const clear = frames.map((f) => f.text).join('\n');
const raw = Buffer.concat([up, down]);
for (const [name, needle] of [['token', ticket.token], ['message', secret], ['folder', ticket.project]]) {
  assert.equal(raw.includes(Buffer.from(needle)), false, `the raw capture holds the ${name}`);
  assert.equal(clear.includes(needle), false, `the unmasked frames hold the ${name}`);
}
// The capture is real: it decodes into the hello and sealed frames.
const ops = frames.map((f) => JSON.parse(f.text).op);
assert.equal(ops.filter((op) => op === 'hello').length, 1);
assert.ok(ops.filter((op) => op === 'sealed').length >= 5, ops.join(','));
assert.deepEqual([...new Set(ops)].sort(), ['hello', 'sealed']);
console.log(`capture: ${up.length} bytes up, ${down.length} bytes down, ${frames.length} text frames (${[...new Set(ops)].join(', ')}); no token, message or folder`);

// Perf where the gate really runs: Electron's main process, whose BoringSSL
// has no XSalsa20 or ChaCha20, so this is the JavaScript cipher there.
const sealPath = JSON.stringify(join(root, 'src/shared/phone-seal.js'));
const perf = JSON.parse(app(`(() => {
  const seal = req(${sealPath});
  const h = seal.makeHello();
  const a = seal.answerHello('t', h);
  const d = seal.acceptAuth('t', h, a.auth);
  const frame = { op: 'send', chat: 'k', text: 'x'.repeat(999900), nonce: 'big' };
  const runs = [];
  for (let i = 0; i < 9; i += 1) {
    const t = performance.now();
    const opened = d.open(JSON.parse(JSON.stringify(a.link.seal(frame))));
    runs.push(performance.now() - t);
    if (opened.text.length !== frame.text.length) throw new Error('bad open');
  }
  runs.sort((x, y) => x - y);
  return JSON.stringify({ median: runs[4], electron: process.versions.electron, node: process.versions.node });
})()`, ['--main']));
console.log(`perf in Electron ${perf.electron} main: 1 MB frame sealed+opened, median of 9: ${perf.median.toFixed(1)} ms`);
assert.ok(perf.median < 50, `${perf.median} ms`);
console.log('phone-link-live ok');
