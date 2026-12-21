// Live proof that a token an old (0.2.0) phone app sends in the clear stops
// working, against a running Conn with Settings > Phone open:
//
//   CONN_MOBILE_HOST=127.0.0.1 CONN_MOBILE_PORT=0 \
//     node .claude/skills/verify/drive.mjs boot --xvfb
//   node scripts/phone-old-app-live.mjs --session /tmp/conn-verify-XXXX
//
// It reads the pairing code and QR the card shows, sends a wrong token and
// then the real one the way the 0.2.0 app does, and watches the open card:
// the wrong one changes nothing, the real one puts a new code on the card
// without the card being reopened, and the old token no longer pairs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPhone } from './lib/phone-client.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { WebSocket } = require('ws');
const { decodeTicket } = require(join(root, 'src/shared/phone-ticket.js'));

const at = process.argv.indexOf('--session');
const session = at > 0 ? process.argv[at + 1] : null;
if (!session) throw new Error('pass --session <path> from drive.mjs boot');
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;

function drive(...args) {
  return execFileSync(process.execPath, [
    join(root, '.claude/skills/verify/drive.mjs'), ...args, '--session', session,
  ], { encoding: 'utf8' }).trim();
}

// What the open Phone card shows: the pairing code (revealed) and the QR.
function shown() {
  return JSON.parse(drive('js', `JSON.stringify({
    code: [...document.querySelectorAll('[data-slot=settings-page] span[title^="conn://"]')].map((e) => e.title)[0] || null,
    qr: document.querySelector('svg[aria-label="Phone connection QR code"] path')?.getAttribute('d') || null,
  })`));
}

async function oldApp(url, token) {
  const old = new WebSocket(url);
  const closed = new Promise((resolve) => old.on('close', (code, reason) => resolve({ code, reason: reason.toString() })));
  await new Promise((resolve) => old.once('open', resolve));
  old.send(JSON.stringify({ op: 'auth', token }));
  return closed;
}

async function until(label, test, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = test();
    if (hit) return Date.now() - start;
    await new Promise((settle) => setTimeout(settle, 100));
  }
  throw new Error(`timed out: ${label}`);
}

drive('js', "window.connChat.settings('phone')");
drive('click', 'Show');
const before = shown();
assert.ok(before.code && before.qr, `the card shows a code and a QR: ${JSON.stringify(before)}`);
const ticket = decodeTicket(before.code);
assert.equal(new URL(ticket.url).hostname, '127.0.0.1', 'boot with CONN_MOBILE_HOST=127.0.0.1 so the gate stays on loopback');
console.log(`card before: token …${ticket.token.slice(-6)}`);

// A clear token that is not the current one: closed 4003, the card stays.
assert.deepEqual(await oldApp(ticket.url, 'f'.repeat(48)), { code: 4003, reason: 'upgrade' });
await new Promise((settle) => setTimeout(settle, 3500));
assert.deepEqual(shown(), before, 'a wrong clear token changed the card');
console.log('wrong clear token: 4003 upgrade, card unchanged after 3.5 s');

// The current token in the clear: closed 4003, and the open card changes
// faster than its 3 s poll, so the window was pushed the new card.
assert.deepEqual(await oldApp(ticket.url, ticket.token), { code: 4003, reason: 'upgrade' });
const ms = await until('the card shows a new code', () => {
  const now = shown();
  return now.code && now.code !== before.code && now.qr !== before.qr;
}, 2500);
const after = shown();
const next = decodeTicket(after.code);
assert.notEqual(next.token, ticket.token);
assert.equal(next.url, ticket.url);
assert.equal(next.project, ticket.project);
console.log(`matching clear token: 4003 upgrade, card shows token …${next.token.slice(-6)} and a new QR after ${ms} ms`);
if (out) console.log(drive('shot', '--out', out));

// The token that crossed the wire no longer pairs; the one on the card does.
const copied = connectPhone(ticket.url, ticket.token);
await copied.waitFor((f) => f.op === 'reject' && f.reason === 'auth');
assert.deepEqual(await copied.closed, { code: 4001, reason: 'auth' });
const phone = connectPhone(ticket.url, next.token);
await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
await phone.close();
drive('key', 'Escape');
console.log('old token: 4001 auth on a sealed auth; new token from the card: paired');
console.log('phone-old-app-live ok');
