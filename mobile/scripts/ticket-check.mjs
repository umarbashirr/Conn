import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'scripts', '.ticket-check-out');
const bundle = join(outDir, 'conn-live.mjs');
const storageStub = join(outDir, 'async-storage.mjs');
const secureStub = join(outDir, 'secure-store.mjs');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
// `mem` is the keystore, where the pairing lives, and `plain` the storage it
// lived in up to 0.4.0. `shut` is a keystore that takes nothing.
writeFileSync(storageStub, `const plain = () => globalThis.__phoneStore.plain;
export default {
  getItem: async (key) => plain().get(key) ?? null,
  setItem: async (key, value) => { plain().set(key, String(value)); },
  removeItem: async (key) => { plain().delete(key); },
};
`);
writeFileSync(secureStub, `const slot = () => globalThis.__phoneStore;
async function wait(name) {
  const held = slot().hold[name];
  if (held) await held;
}
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
export const isAvailableAsync = async () => true;
export async function getItemAsync(key) {
  await wait('get');
  if (slot().shut) throw new Error('keystore');
  return slot().mem.get(key) ?? null;
}
export async function setItemAsync(key, value) {
  await wait('set');
  if (slot().shut) throw new Error('keystore');
  slot().mem.set(key, String(value));
}
export async function deleteItemAsync(key) {
  slot().removes += 1;
  await wait('remove');
  slot().mem.delete(key);
}
`);

await build({
  entryPoints: [join(root, 'src/conn-live.ts')],
  outfile: bundle,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  alias: {
    '@react-native-async-storage/async-storage': storageStub,
    'expo-secure-store': secureStub,
  },
});

const KEY = 'conn.phone.ticket';
const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo;
assert.equal(app.android.allowBackup, false, 'Android backs up what the app keeps');
const project = '/tmp/conn phone';
const ticketA = `conn://gate?${new URLSearchParams({
  url: 'ws://127.0.0.1:4777',
  token: 'alpha-token',
  project,
}).toString()}`;
const ticketB = `conn://gate?${new URLSearchParams({
  url: 'ws://10.0.0.8:4788',
  token: 'beta-token',
  project: '/work/beta',
}).toString()}`;

// The desktop's half of the sealed link, from the same shared code.
const seal = createRequire(join(root, '..', 'src', 'shared', 'phone-seal.js'))('./phone-seal.js');
const TOKENS = ['alpha-token', 'beta-token'];

// A desktop on the other end of the phone's socket. It opens with a hello,
// takes the phone's sealed auth, and keeps `sent` as the frames the phone
// sent once opened; `wire` is what actually crossed. `deliver` seals a
// frame to the phone.
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static made = [];

  // A desktop from before the sealed link, which never sends a hello.
  static old = false;

  constructor(url) {
    this.url = url;
    this.old = FakeSocket.old;
    this.readyState = FakeSocket.CONNECTING;
    this.sent = [];
    this.wire = [];
    this.link = null;
    this.token = null;
    this.hello = seal.makeHello();
    FakeSocket.made.push(this);
    queueMicrotask(() => {
      if (this.readyState !== FakeSocket.CONNECTING) return;
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
      if (!this.old) this.onmessage?.({ data: JSON.stringify(this.hello) });
    });
  }

  send(data) {
    const text = String(data);
    this.wire.push(text);
    const outer = JSON.parse(text);
    if (!this.link) {
      for (const token of TOKENS) {
        const link = seal.acceptAuth(token, this.hello, outer);
        if (!link) continue;
        this.link = link;
        this.token = token;
        this.sent.push(JSON.stringify({ op: 'auth' }));
        return;
      }
      throw new Error(`the fake desktop could not open the phone's first frame: ${text}`);
    }
    const frame = this.link.open(outer);
    if (!frame) throw new Error(`the fake desktop could not open: ${text}`);
    this.sent.push(JSON.stringify(frame));
  }

  deliver(frame) {
    this.onmessage?.({ data: JSON.stringify(this.link.seal(frame)) });
  }

  close(code = 1000, reason = '') {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

globalThis.WebSocket = FakeSocket;

let loads = 0;

function freshStore(hold = {}) {
  globalThis.__phoneStore = { mem: new Map(), plain: new Map(), hold, removes: 0 };
  FakeSocket.made = [];
  return globalThis.__phoneStore;
}

async function load() {
  loads += 1;
  return import(`${pathToFileURL(bundle).href}?n=${loads}`);
}

async function until(label, fn) {
  for (let i = 0; i < 30; i += 1) {
    if (fn()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function openSockets() {
  return FakeSocket.made.filter((socket) => socket.readyState !== FakeSocket.CLOSED);
}

const empty = freshStore();
const first = await load();
const seen = [];
first.onPhone((next) => seen.push(next));
assert.equal(seen.at(-1), 'pending');
first.connectLive();
await until('empty', () => seen.at(-1) === 'empty');
assert.equal(empty.mem.size, 0);
assert.equal(FakeSocket.made.length, 0);
const events = [];
first.attachLive((event) => events.push(event));
await first.sendTurn('chat-1', { text: 'hello', photos: [] });
assert.equal(events.some((event) => event.item?.id === 'gate-project'), true);
assert.equal(await first.adoptTicket('not a ticket'), false);
assert.equal(empty.mem.size, 0);
assert.equal(FakeSocket.made.length, 0);
assert.equal(openSockets().length, 0);

assert.equal(await first.adoptTicket(`  ${ticketA}\n`), true);
await until('auth', () => FakeSocket.made.some((socket) => socket.sent.length > 0));
assert.equal(empty.mem.get(KEY), ticketA.trim());
assert.equal(openSockets().length, 1);
const firstSocket = openSockets()[0];
assert.equal(firstSocket.url, 'ws://127.0.0.1:4777');
assert.deepEqual(JSON.parse(firstSocket.sent[0]), { op: 'auth' });
assert.equal(firstSocket.token, 'alpha-token');
firstSocket.deliver({ op: 'ack', of: 'auth' });
await first.sendTurn('chat-1', { text: 'hello from the phone', photos: [] });
const sent = firstSocket.sent.map((raw) => JSON.parse(raw));
const turn = sent.find((frame) => frame.op === 'send');
assert.equal(turn.project, project);
assert.equal(turn.text, 'hello from the phone');
// What crossed the socket: the sealed auth and the sealed turn, never the
// token or the words.
assert.equal(firstSocket.wire.length, firstSocket.sent.length);
assert.ok(firstSocket.wire.every((raw) => JSON.parse(raw).op === 'sealed'));
assert.equal(firstSocket.wire.some((raw) => raw.includes('alpha-token')), false);
assert.equal(firstSocket.wire.some((raw) => raw.includes('hello from the phone')), false);

assert.equal(await first.adoptTicket('still not a ticket'), false);
assert.equal(firstSocket.readyState, FakeSocket.OPEN);
assert.equal(empty.mem.get(KEY), ticketA.trim());
assert.equal(openSockets().length, 1);

assert.equal(await first.adoptTicket(ticketB), true);
await until('replaced', () => openSockets().length === 1 && openSockets()[0] !== firstSocket);
assert.equal(firstSocket.readyState, FakeSocket.CLOSED);
assert.equal(openSockets()[0].url, 'ws://10.0.0.8:4788');
assert.equal(events.some((event) => event.item?.text === 'the link to Conn dropped'), false);
assert.equal(empty.mem.get(KEY), ticketB);

const stored = freshStore();
stored.mem.set(KEY, ticketA);
const second = await load();
const storedStatus = [];
second.onPhone((next) => storedStatus.push(next));
second.connectLive();
await until('hydrated socket', () => openSockets().some((socket) => socket.url === 'ws://127.0.0.1:4777'));
assert.equal(storedStatus.at(-1), 'bound');

const corrupt = freshStore();
corrupt.mem.set(KEY, 'not-a-ticket');
const third = await load();
const corruptStatus = [];
third.onPhone((next) => corruptStatus.push(next));
third.connectLive();
await until('corrupt cleared', () => corruptStatus.at(-1) === 'empty');
assert.equal(corrupt.mem.has(KEY), false);
assert.equal(FakeSocket.made.length, 0);

let releaseGet;
const raced = freshStore({
  get: new Promise((resolve) => { releaseGet = resolve; }),
});
const fourth = await load();
fourth.connectLive();
const racedAdopt = fourth.adoptTicket(ticketA);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(raced.removes, 0);
releaseGet();
assert.equal(await racedAdopt, true);
await until('race settled', () => raced.mem.get(KEY) === ticketA);
assert.equal(raced.removes, 0);
assert.equal(raced.mem.get(KEY), ticketA);

let releaseRemove;
const overlap = freshStore({
  remove: new Promise((resolve) => { releaseRemove = resolve; }),
});
overlap.mem.set(KEY, 'garbage');
const fifth = await load();
fifth.connectLive();
await until('remove started', () => overlap.removes === 1);
const adopted = fifth.adoptTicket(ticketB);
await new Promise((resolve) => setImmediate(resolve));
releaseRemove();
assert.equal(await adopted, true);
await until('remove then write', () => overlap.mem.get(KEY) === ticketB);
assert.equal(overlap.mem.get(KEY), ticketB);

let releaseSet;
const late = freshStore({
  set: new Promise((resolve) => { releaseSet = resolve; }),
});
const sixth = await load();
let current = 'pending';
const stopLate = sixth.onPhone((next) => { current = next; });
sixth.connectLive();
await until('late empty', () => current === 'empty');
stopLate();
const older = sixth.adoptTicket(ticketA);
const newer = sixth.adoptTicket(ticketB);
await new Promise((resolve) => setImmediate(resolve));
releaseSet();
assert.equal(await older, false);
assert.equal(await newer, true);
assert.equal(late.mem.get(KEY), ticketB);
await until('newer socket', () => openSockets().length === 1 && openSockets()[0].url === 'ws://10.0.0.8:4788');
assert.equal(openSockets().length, 1);

const liveSrc = readFileSync(join(root, 'src/conn-live.ts'), 'utf8');
assert.equal((liveSrc.match(/\.send\(/g) ?? []).length, 1);

function parsed(sock) {
  return sock.sent.map((raw) => JSON.parse(raw));
}

const linked = freshStore();
const phone = await load();
const phoneStatus = [];
phone.onPhone((next) => phoneStatus.push(next));
phone.connectLive();
await until('linked empty', () => phoneStatus.at(-1) === 'empty');
assert.equal(await phone.adoptTicket(ticketA), true);
await until('linked auth', () => openSockets().some((sock) => sock.sent.length > 0));
const linkedSock = openSockets()[0];
const socketsAfterLink = FakeSocket.made.length;
linkedSock.deliver({ op: 'ack', of: 'auth' });
assert.equal(await phone.adoptTicket(ticketA), true);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(openSockets().length, 1);
assert.equal(openSockets()[0], linkedSock);
assert.equal(FakeSocket.made.length, socketsAfterLink);

const movedProject = '/tmp/conn phone/next';
const movedTicket = `conn://gate?${new URLSearchParams({
  url: 'ws://127.0.0.1:4777',
  token: 'alpha-token',
  project: movedProject,
}).toString()}`;
linkedSock.deliver({ op: 'ticket', ticket: movedTicket });
await until('folder pushed', () => linked.mem.get(KEY) === movedTicket);
assert.equal(openSockets().length, 1);
assert.equal(openSockets()[0], linkedSock);

await phone.sendTurn('s9', { text: 'fresh', photos: [] });
const freshTurn = parsed(linkedSock).filter((frame) => frame.op === 'send').at(-1);
assert.equal(freshTurn.chat, 's9');
assert.equal(freshTurn.text, 'fresh');
assert.equal(freshTurn.provider, 'claude');
assert.equal(freshTurn.session, null);
assert.equal(freshTurn.project, movedProject);
assert.equal(Object.hasOwn(freshTurn, 'images'), false);

const listedNonce = parsed(linkedSock).filter((frame) => frame.op === 'projects').at(-1).nonce;
linkedSock.deliver({
  op: 'ack',
  of: 'projects',
  nonce: listedNonce,
  ok: true,
  folders: [{
    dir: movedProject,
    name: 'next',
    chats: [{ id: '019a6c', title: 'Zinc', at: 10, provider: 'codex' }],
    done: [],
  }],
});
await phone.sendTurn('h:codex:019a6c', { text: 'continue', photos: [] });
const codexTurn = parsed(linkedSock).filter((frame) => frame.op === 'send').at(-1);
assert.equal(codexTurn.chat, 'h:codex:019a6c');
assert.equal(codexTurn.provider, 'codex');
assert.equal(codexTurn.session, '019a6c');
assert.equal(codexTurn.project, movedProject);

const answered = { questions: [{ question: 'Which files?' }], answers: { 'Which files?': 'src/a.ts' } };
await phone.decidePerm('h:codex:019a6c', 'p-ask', {
  kind: 'answers',
  input: answered,
});
const decision = parsed(linkedSock).filter((frame) => frame.op === 'decide').at(-1);
assert.equal(decision.decision, 'allow');
assert.deepEqual(decision.input, answered);
assert.equal(Object.hasOwn(decision, 'provider'), false);

const noted = [];
phone.attachLive((event) => noted.push(event));
const laterProject = '/tmp/conn phone/later';
const laterTicket = `conn://gate?${new URLSearchParams({
  url: 'ws://127.0.0.1:4777',
  token: 'alpha-token',
  project: laterProject,
}).toString()}`;
const sendsBeforeDrop = parsed(linkedSock).filter((frame) => frame.chat === 'h:codex:019a6c' && frame.op === 'send').length;
linkedSock.deliver({ op: 'ticket', ticket: laterTicket });
await until('dropped folder', () => linked.mem.get(KEY) === laterTicket);
await phone.sendTurn('h:codex:019a6c', { text: 'gone', photos: [] });
assert.equal(
  parsed(linkedSock).filter((frame) => frame.chat === 'h:codex:019a6c' && frame.op === 'send').length,
  sendsBeforeDrop,
);
assert.equal(noted.some((event) => event.item?.text === 'That chat is not in this folder.'), true);

let releaseScan;
const pending = freshStore();
const racing = await load();
const racingStatus = [];
racing.onPhone((next) => racingStatus.push(next));
racing.connectLive();
await until('racing empty', () => racingStatus.at(-1) === 'empty');
assert.equal(await racing.adoptTicket(ticketA), true);
await until('racing socket', () => openSockets().some((sock) => sock.url === 'ws://127.0.0.1:4777'));
const racingSock = openSockets()[0];
racingSock.deliver({ op: 'ack', of: 'auth' });
pending.hold.set = new Promise((resolve) => { releaseScan = resolve; });
const scanning = racing.adoptTicket(ticketB);
await new Promise((resolve) => setImmediate(resolve));
const pushed = `conn://gate?${new URLSearchParams({
  url: 'ws://127.0.0.1:4777',
  token: 'alpha-token',
  project: '/tmp/conn phone/pushed',
}).toString()}`;
racingSock.deliver({ op: 'ticket', ticket: pushed });
releaseScan();
assert.equal(await scanning, true);
await until('scan won', () => pending.mem.get(KEY) === ticketB && openSockets().some((sock) => sock.url === 'ws://10.0.0.8:4788'));
assert.equal(pending.mem.get(KEY), ticketB);
assert.equal(openSockets().some((sock) => sock.url === 'ws://10.0.0.8:4788'), true);

const gateRequire = createRequire(join(root, '..', 'src', 'main', 'mobile-gate.js'));
const { imageHead } = gateRequire('../shared/attachments.js');
const { replyOf, withAnswers } = gateRequire('../shared/ask-answers.js');
const { startMobileGate } = gateRequire('./mobile-gate.js');

const replayProject = '/tmp/conn phone/replay';
const replayTicket = `conn://gate?${new URLSearchParams({
  url: 'ws://127.0.0.1:4777',
  token: 'alpha-token',
  project: replayProject,
}).toString()}`;
const jpeg = 'aaaa';
freshStore();
const replayPhone = await load();
replayPhone.connectLive();
assert.equal(await replayPhone.adoptTicket(replayTicket), true);
await until('replay socket', () => openSockets().some((sock) => sock.sent.length > 0));
const replaySock = openSockets()[0];
replaySock.deliver({ op: 'ack', of: 'auth' });
const replayChats = parsed(replaySock).filter((frame) => frame.op === 'projects').at(-1);
replaySock.deliver({
  op: 'ack',
  of: 'projects',
  nonce: replayChats.nonce,
  ok: true,
  folders: [{
    dir: replayProject,
    name: 'replay',
    chats: [{ id: '019a6c', title: 'Zinc', at: 10, provider: 'codex' }],
    done: [],
  }],
});
await replayPhone.sendTurn('h:codex:019a6c', {
  text: 'see this',
  photos: [{
    name: 'desk.jpg',
    media: 'image/jpeg',
    data: jpeg,
    uri: 'file:///desk.jpg',
    width: 32,
    height: 24,
  }],
});
const questions = [{
  question: 'Which files?',
  options: [{ label: 'src/a.ts', preview: 'keep' }],
}];
const reply = replyOf(questions, { 'Which files?': ['src/a.ts'] }, {});
const replacement = withAnswers({ questions }, reply);
await replayPhone.decidePerm('h:codex:019a6c', 'p-ask', {
  kind: 'answers',
  input: replacement,
});
const rawSend = replaySock.sent.find((raw) => {
  const frame = JSON.parse(raw);
  return frame.op === 'send' && Array.isArray(frame.images);
});
const rawDecide = replaySock.sent.find((raw) => {
  const frame = JSON.parse(raw);
  return frame.op === 'decide' && frame.id === 'p-ask';
});
assert.equal(typeof rawSend, 'string');
assert.equal(typeof rawDecide, 'string');
const phoneSend = JSON.parse(rawSend);
assert.equal(phoneSend.provider, 'codex');
assert.equal(phoneSend.chat, 'h:codex:019a6c');
assert.equal(phoneSend.session, '019a6c');
assert.notEqual(phoneSend.chat, phoneSend.session);
assert.equal(phoneSend.text, `${imageHead('desk.jpg')}\n\nsee this`);
assert.deepEqual(phoneSend.images, [{ media: 'image/jpeg', data: jpeg }]);

const savedEnv = {
  host: process.env.CONN_MOBILE_HOST,
  port: process.env.CONN_MOBILE_PORT,
  token: process.env.CONN_MOBILE_TOKEN,
};
process.env.CONN_MOBILE_HOST = '127.0.0.1';
process.env.CONN_MOBILE_PORT = '0';
process.env.CONN_MOBILE_TOKEN = 'replay-token';
const turns = [];
const decisions = [];
let gate;
let client;
try {
  gate = await startMobileGate({
    focused: () => replayProject,
    knownProject: (dir) => dir === resolve(replayProject),
    deliverTurn: async (turn) => {
      turns.push(turn);
      return { sessionId: 'kept' };
    },
    deliverDecision: (decision) => {
      decisions.push(decision);
      return true;
    },
    listChats: async () => ({ folder: 'replay', chats: [] }),
    readTranscript: async () => ({ messages: [] }),
  });
  const card = gate.card();
  assert.equal(card.status, 'ready', card.note);
  const dial = card.lines.find((line) => line.label === 'Address').value;
  // The phone's frames as it sealed them for the fake desktop, sealed again
  // for the real gate.
  const { connectPhone } = await import(pathToFileURL(join(root, '..', 'scripts', 'lib', 'phone-client.mjs')).href);
  client = connectPhone(dial, 'replay-token');
  const heard = client.frames;
  await client.waitFor((frame) => frame.op === 'ack' && frame.of === 'auth', 2000);
  client.sendRaw(JSON.stringify(client.link.sealText(rawSend)));
  client.sendRaw(JSON.stringify(client.link.sealText(rawDecide)));
  const started = Date.now();
  while (turns.length < 1 || decisions.length < 1) {
    if (Date.now() - started > 2000) {
      throw new Error(`gate did not deliver: ${JSON.stringify(heard)}`);
    }
    await new Promise((settle) => setTimeout(settle, 10));
  }
  assert.equal(turns[0].provider, 'codex');
  assert.equal(turns[0].chat, 'h:codex:019a6c');
  assert.equal(turns[0].session, '019a6c');
  assert.notEqual(turns[0].chat, turns[0].session);
  assert.equal(turns[0].text, `${imageHead('desk.jpg')}\n\nsee this`);
  assert.deepEqual(turns[0].images, [{ media: 'image/jpeg', data: jpeg }]);
  assert.equal(turns[0].project, resolve(replayProject));
  assert.equal(decisions[0].decision, 'allow');
  assert.equal(decisions[0].id, 'p-ask');
  assert.deepEqual(decisions[0].input, replacement);
} finally {
  if (client) client.close();
  if (gate) gate.stop();
  if (savedEnv.host === undefined) delete process.env.CONN_MOBILE_HOST;
  else process.env.CONN_MOBILE_HOST = savedEnv.host;
  if (savedEnv.port === undefined) delete process.env.CONN_MOBILE_PORT;
  else process.env.CONN_MOBILE_PORT = savedEnv.port;
  if (savedEnv.token === undefined) delete process.env.CONN_MOBILE_TOKEN;
  else process.env.CONN_MOBILE_TOKEN = savedEnv.token;
}

// A phone paired by 0.4.0 comes back paired, and the pairing leaves the plain
// storage that goes into backups. A newer scan by an old app wins over what
// the keystore still has, and a keystore that fails costs nobody the pairing.
for (const [kept, shut] of [[null, false], [ticketB, false], [null, true]]) {
  const phone = freshStore();
  phone.shut = shut;
  phone.plain.set(KEY, ticketA);
  if (kept) phone.mem.set(KEY, kept);
  const moved = await load();
  const seen = [];
  moved.onPhone((status) => seen.push(status));
  moved.connectLive();
  await until('the old pairing', () => openSockets().some((sock) => sock.url === 'ws://127.0.0.1:4777'));
  assert.equal(seen.at(-1), 'bound');
  assert.equal(phone.plain.has(KEY), shut, 'the pairing is still in plain storage');
  assert.equal(phone.mem.get(KEY), shut ? undefined : ticketA);
}
// A keystore that cannot open its value is a phone to pair again, not a crash.
{
  const phone = freshStore();
  phone.shut = true;
  phone.mem.set(KEY, ticketA);
  const locked = await load();
  const seen = [];
  locked.onPhone((status) => seen.push(status));
  locked.connectLive();
  await until('no pairing', () => seen.at(-1) === 'empty');
}

// A desktop frame that does not open drops the socket; the phone dials again.
{
  freshStore();
  const tampered = await load();
  tampered.connectLive();
  assert.equal(await tampered.adoptTicket(ticketA), true);
  await until('tamper auth', () => openSockets().some((sock) => sock.sent.length > 0));
  const sock = openSockets()[0];
  sock.deliver({ op: 'ack', of: 'auth' });
  const box = seal.fromBase64(sock.link.seal({ op: 'team', team: { v: 1 } }).c);
  box[3] ^= 1;
  sock.onmessage({ data: JSON.stringify({ op: 'sealed', n: seal.makeHello().n, c: seal.toBase64(box) }) });
  assert.equal(sock.readyState, FakeSocket.CLOSED);
}

// A clear reject is the desktop refusing this phone's token.
{
  freshStore();
  const refused = await load();
  const states = [];
  refused.onLink((state) => states.push(state));
  refused.connectLive();
  assert.equal(await refused.adoptTicket(ticketA), true);
  await until('refused auth', () => openSockets().some((sock) => sock.sent.length > 0));
  const sock = openSockets()[0];
  sock.onmessage({ data: JSON.stringify({ op: 'reject', reason: 'auth' }) });
  sock.close(4001, 'auth');
  assert.equal(states.at(-1).reason, 'Conn didn’t accept this phone. Scan the code again.');
}

// A desktop with no hello is too old: after 5 s the phone says so.
{
  freshStore();
  FakeSocket.old = true;
  const stale = await load();
  const states = [];
  stale.onLink((state) => states.push(state));
  stale.connectLive();
  assert.equal(await stale.adoptTicket(ticketA), true);
  await until('old socket', () => openSockets().length === 1);
  const sock = openSockets()[0];
  await new Promise((settle) => setTimeout(settle, 5200));
  assert.equal(sock.sent.length, 0, 'nothing is sent before a hello');
  assert.equal(sock.readyState, FakeSocket.CLOSED);
  assert.equal(states.at(-1).reason, 'Update Conn on your computer to use this phone.');
  FakeSocket.old = false;
}

console.log('ticket-check ok');
// The stale phone keeps dialling its old desktop; nothing else is left.
process.exit(0);
