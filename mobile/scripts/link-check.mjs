// The link over time: a streamed reply drawn a few times a second, a link
// that dies without closing, a drop in the middle of a reply, and leaving the
// app and coming back. The real store and link code run against a desktop
// played here, on a clock turned by hand.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'scripts', '.link-check-out');
const require = createRequire(import.meta.url);
const { makeHello, acceptAuth } = require('../../src/shared/phone-seal.js');
const { encodeTicket } = require('../../src/shared/phone-ticket.js');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const stub = (name, text) => {
  writeFileSync(join(out, name), text);
  return join(out, name);
};
const nothing = stub('nothing.js', `
export const Platform = { OS: 'android', select: (m) => m.android ?? m.default };
export const StyleSheet = { create: (s) => s };
export const Appearance = { getColorScheme: () => 'dark', addChangeListener: () => ({ remove() {} }) };
export const View = null, Text = null, Pressable = null, Image = null, Ionicons = null, MarkdownText = null, takePhotos = null;
export const isAvailableAsync = async () => false;
const kept = globalThis.__kept ??= new Map();
export default {
  getItem: async (key) => kept.get(key) ?? null,
  setItem: async (key, value) => { kept.set(key, value); },
  removeItem: async (key) => { kept.delete(key); },
};
`);
await build({
  stdin: { contents: "export * from './src/chat'; export * from './src/conn-live'; export { blocksOf, sameBlock } from './src/model';", resolveDir: root, loader: 'ts' },
  outfile: join(out, 'app.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  logLevel: 'error',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  alias: { 'react-native': nothing, '@react-native-async-storage/async-storage': nothing, 'expo-secure-store': nothing, '@expo/vector-icons': nothing },
  plugins: [{ name: 'stubs', setup: (b) => { b.onResolve({ filter: /^\.\/(photos|markdown-text)$/ }, () => ({ path: nothing })); } }],
});

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_797_000_000_000 });
const pass = (ms) => mock.timers.tick(ms);
const soon = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

// ---- The desktop ----------------------------------------------------------

const TOKEN = 'a'.repeat(32);
const DIR = '/home/me/shop';
const S = 'h:claude:s1';
const desk = { sockets: [], got: [], messages: [], state: 'idle', mute: false, old: false, holdSends: false };

globalThis.WebSocket = class Socket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 0;
  url = '';
  constructor(url) {
    this.url = url;
    desk.sockets.push(this);
  }
  accept() {
    this.readyState = 1;
    this.onopen();
    this.hello = makeHello();
    this.onmessage({ data: JSON.stringify(this.hello) });
  }
  push(frame) {
    if (this.readyState === 1) this.onmessage({ data: JSON.stringify(this.link.seal(frame)) });
  }
  send(text) {
    if (desk.mute) return;
    const wire = JSON.parse(text);
    if (!this.link) {
      this.link = acceptAuth(TOKEN, this.hello, wire);
      assert.ok(this.link);
      this.push({ op: 'ack', of: 'auth' });
      return;
    }
    const frame = this.link.open(wire);
    desk.got.push(frame);
    if (frame.op === 'ping') this.push(desk.old ? { op: 'ack', error: 'unknown op' } : { op: 'ack', of: 'ping' });
    if (frame.op === 'projects') {
      this.push({ op: 'ack', of: 'projects', nonce: frame.nonce, ok: true, folders: [{ dir: DIR, name: 'shop', chats: [
        { id: 's1', title: 'Coupon', at: Date.now(), provider: 'claude', state: desk.state },
        { id: 's2', title: 'Other', at: Date.now() - 1, provider: 'claude', state: 'idle' },
      ], done: [] }] });
    }
    if (frame.op === 'transcript') this.push({ op: 'ack', of: 'transcript', nonce: frame.nonce, id: frame.id, ok: true, messages: desk.messages });
    if (frame.op === 'send' && !desk.holdSends) this.push({ op: 'ack', of: 'send', chat: frame.chat, nonce: frame.nonce, ok: true, sessionId: 's1' });
  }
  // A close on a dead network says nothing for a long time.
  close() {
    this.readyState = desk.mute ? 2 : 3;
    if (!desk.mute) this.onclose?.({ code: 1000, reason: '' });
  }
  drop() {
    this.readyState = 3;
    this.onclose({ code: 1006, reason: '' });
  }
};
const socket = () => desk.sockets.at(-1);
const dialled = () => desk.sockets.map((s) => s.url);
const asked = (op) => desk.got.filter((frame) => frame.op === op).length;
const msg = (body) => socket().push({ op: 'live', channel: 'agent:message', payload: { chat: S, msg: body } });
const stream = (event) => msg({ type: 'stream_event', parent_tool_use_id: null, event });
const begin = () => stream({ type: 'content_block_start', index: 0, content_block: { type: 'text' } });
const words = (text) => stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
const stop = () => stream({ type: 'content_block_stop', index: 0 });
const whole = (text) => msg({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const ended = () => msg({ type: 'result', subtype: 'success', duration_ms: 1000 });
const user = (uuid, text) => ({ type: 'user', uuid, message: { role: 'user', content: text } });
const said = (uuid, text) => ({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const call = (uuid, id, command) => ({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
const result = (uuid, id, content) => ({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });

// ---- The phone --------------------------------------------------------------

const app = await import(pathToFileURL(join(out, 'app.mjs')).href);
const { chat, peekChatState, peekScreen, blocksOf, sameBlock } = app;
let link = null;
const banners = [];
app.onLink((next) => { link = next; banners.push(next.online ? 'online' : next.reason); });
const items = (id = S) => peekChatState().itemsBySession[id] ?? [];
const texts = (id = S) => items(id).map((item) => item.text ?? item.title ?? item.name);
const unique = () => assert.equal(new Set(items().map((item) => item.id)).size, items().length, 'every item has its own id');

app.connectLive();
await soon();
await app.adoptTicket(encodeTicket({ url: 'ws://10.0.0.2:4777', token: TOKEN, project: DIR }));
socket().accept();
assert.equal(link.online, true);
desk.messages = [user('u1', 'Fix the coupon'), said('a1', 'Fixed.')];
chat.open(S);
assert.deepEqual(texts(), ['Fix the coupon', 'Fixed.']);

// A reply in many pieces is drawn a few times, and ends whole.
{
  let draws = 0;
  let last = peekChatState();
  const look = () => {
    if (peekChatState() !== last) draws += 1;
    last = peekChatState();
  };
  begin();
  const reply = 'I moved the rounding into one function. '.repeat(10);
  const first = blocksOf(peekScreen().rows, true);
  for (const piece of reply.match(/.{1,4}/gs)) {
    words(piece);
    look();
    pass(10);
    look();
  }
  assert.ok(draws >= 8 && draws <= 14, `100 pieces over a second are drawn about 12 times, not ${draws}`);
  const now = blocksOf(peekScreen().rows, true);
  assert.deepEqual(now.map((block, i) => sameBlock(block, first[i])), [true, true, false], 'only the block being written has changed');
  words('Done.');
  msg({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } });
  assert.equal(items().at(-2).text, `${reply}Done.`, 'words come before what follows them');
  stop();
  ended();
  assert.equal(items().filter((item) => item.kind === 'assistant').length, 2);
  assert.equal(peekScreen().running, false);
}

// The link drops halfway through a reply. The computer finishes that turn and
// runs another before the phone is back.
{
  desk.messages.push(user('u2', 'yes'), said('a2', 'Which one?'));
  socket().push({ op: 'live', channel: 'agent:echo', payload: { chat: S, id: 'e1', text: 'yes' } });
  begin();
  words('Which ');
  pass(100);
  const partial = items().at(-1).id;
  desk.state = 'idle';
  desk.messages.push(user('u3', 'yes'), call('a3', 't9', 'npm test'), result('r3', 't9', 'ok'), said('a4', 'All tests pass.'));
  socket().drop();
  assert.match(link.reason, /^Reconnecting/);
  assert.equal(peekScreen().running, true);
  pass(1000);
  socket().accept();
  assert.equal(link.online, true);
  unique();
  assert.deepEqual(texts().slice(-5), ['yes', 'Which one?', 'yes', 'Bash', 'All tests pass.'], 'what was missed is there, once, in order');
  assert.equal(items().find((item) => item.text === 'Which one?').id, partial, 'the half reply is completed where it stood');
  assert.equal(peekScreen().running, false, 'a turn that ended unheard is not left running');
  const settled = items();
  socket().drop();
  pass(1000);
  socket().accept();
  assert.deepEqual(items(), settled, 'another drop with nothing missed changes nothing');
  assert.ok(items().every((item, i) => item === settled[i]), 'and redraws nothing');
}

// The turn is still going when the link comes back: the rest of the reply has
// a hole before it, so the half waits for the whole message.
{
  desk.state = 'working';
  begin();
  words('Now the ');
  pass(100);
  socket().drop();
  pass(1000);
  socket().accept();
  words(' receipt.');
  pass(100);
  assert.equal(texts().at(-1), 'Now the ', 'no words are joined across the hole');
  whole('Now the cart and the receipt.');
  stop();
  assert.equal(texts().at(-1), 'Now the cart and the receipt.');
  assert.equal(texts().filter((text) => text?.startsWith('Now the')).length, 1);
  assert.equal(peekScreen().running, true);
  ended();
  assert.equal(peekScreen().running, false, 'the list saying it works is out of date once the turn ends');
  desk.state = 'idle';
  desk.messages.push(said('a5', 'Now the cart and the receipt.'));
}

// A longer chat than a transcript holds keeps its older part, and its cards.
{
  socket().push({ op: 'live', channel: 'agent:permission', payload: { chat: S, id: 'p1', tool: 'Bash', title: 'Run a command?', input: { command: 'rm x' } } });
  const old = texts();
  desk.messages = [...desk.messages.slice(-3), user('u6', 'Next')];
  socket().drop();
  pass(1000);
  socket().accept();
  unique();
  assert.deepEqual(texts(), [...old.slice(0, -1), 'Next', 'Run a command?'], 'older messages stay in front and the open card stays last');
  chat.answer(S, 'p1', 'allow');
  socket().push({ op: 'ack', of: 'decide', chat: S, id: 'p1', ok: true });
}

// A chat that was not open is read again when it is.
{
  const before = asked('transcript');
  chat.back();
  chat.open(S);
  assert.equal(asked('transcript'), before, 'a chat read on this connection is not read twice');
  chat.back();
  socket().drop();
  pass(1000);
  chat.open(S);
  assert.equal(asked('transcript'), before, 'nothing can be asked while the link is down');
  socket().accept();
  assert.equal(asked('transcript'), before + 1, 'the open chat is read as soon as it is up');
}

// A dead link, one that neither answers nor closes, is found and replaced.
{
  const n = desk.sockets.length;
  desk.old = true;
  for (let i = 0; i < 8; i += 1) pass(15_000);
  assert.ok(asked('ping') >= 7);
  assert.equal(desk.sockets.length, n, 'a quiet link that answers stays, on an older desktop too');
  desk.old = false;
  desk.mute = true;
  pass(15_000);
  pass(8000);
  assert.equal(link.online, false, 'a dead link is said within 23 seconds');
  desk.mute = false;
  pass(1000);
  assert.equal(desk.sockets.length, n + 1);
  socket().accept();
  assert.equal(link.online, true);
  // Sending on one finds out sooner, and the message still arrives.
  desk.mute = true;
  chat.setDraft('Still there?');
  chat.send();
  pass(8000);
  assert.equal(link.online, false);
  desk.mute = false;
  pass(1000);
  socket().accept();
  assert.equal(desk.got.filter((frame) => frame.text === 'Still there?').length, 1);
  assert.equal(texts().filter((text) => text === 'Still there?').length, 1);
  ended();
}

// Leaving the app closes the link, and coming back is not announced.
{
  banners.length = 0;
  const n = desk.sockets.length;
  app.pauseLive();
  assert.equal(socket().readyState, 3, 'nothing is heard off the screen');
  pass(600_000);
  assert.equal(desk.sockets.length, n, 'and nothing is tried');
  desk.messages.push(user('u7', 'Later'), said('a7', 'Done while you were away.'));
  app.resumeLive();
  pass(300);
  socket().accept();
  assert.equal(texts().at(-1), 'Done while you were away.');
  pass(5000);
  assert.deepEqual(banners, [], 'no banner for a quick return');
  // A message written while the phone was reconnecting stays after what it
  // missed, though the transcript does not have it yet.
  app.pauseLive();
  desk.messages.push(said('a8', 'One more thing.'));
  app.resumeLive();
  chat.setDraft('Thanks');
  chat.send();
  socket().accept();
  assert.deepEqual(texts().slice(-2), ['One more thing.', 'Thanks']);
  desk.messages.push(user('u9', 'Thanks'));
  ended();
  banners.length = 0;
  // When the computer is not there, it is said.
  app.pauseLive();
  app.resumeLive();
  pass(1500);
  assert.match(banners.at(-1), /^Reconnecting/);
  socket().accept();
  // A message on its way is seen through first.
  desk.holdSends = true;
  chat.setDraft('Go on');
  chat.send();
  app.pauseLive();
  assert.equal(socket().readyState, 1, 'the link stays up for an unanswered message');
  const sent = desk.got.findLast((frame) => frame.op === 'send');
  socket().push({ op: 'ack', of: 'send', chat: sent.chat, nonce: sent.nonce, ok: true, sessionId: 's1' });
  assert.equal(socket().readyState, 3, 'and closes once it is answered');
}

// A photo sent with no words keeps its picture, and is not taken for another
// message that the phone missed.
{
  app.resumeLive();
  socket().accept();
  desk.holdSends = false;
  chat.addPhoto({ uri: 'file:///p.jpg', width: 4, height: 3, name: 'p.jpg', media: 'image/jpeg', data: 'AAAA' });
  chat.send();
  ended();
  const at = items().findLastIndex((item) => item.photos);
  desk.messages.push(user('u10', '[attached image] p.jpg'), user('u11', 'And this'));
  socket().drop();
  pass(1000);
  socket().accept();
  unique();
  assert.equal(items()[at].photos.length, 1);
  assert.equal(items().filter((item) => item.photos).length, 1);
  assert.equal(texts().filter((text) => text?.startsWith('[attached')).length, 0);
  assert.equal(texts().at(-1), 'And this');
}

// Told off the screen: the link stays, with the team view alone. The phone's
// clock runs only while a link is being made or tried.
{
  app.resumeLive();
  if (socket().readyState === 0) socket().accept();
  const holds = [];
  const views = [];
  app.keepLinked({ hold: (on) => { if (holds.at(-1) !== on) holds.push(on); }, team: (team, hidden) => views.push([team.n, hidden]) });
  socket().push({ op: 'team', team: { n: 1 } });
  const n = desk.sockets.length;
  app.pauseLive();
  assert.equal(socket().readyState, 1, 'the link stays up');
  assert.equal(asked('watch'), 1, 'and the computer is told');
  const pings = asked('ping');
  pass(600_000);
  assert.equal(asked('ping'), pings, 'the phone is not woken to ask');
  const drawn = peekChatState();
  socket().push({ op: 'team', team: { n: 2 } });
  assert.deepEqual(views, [[1, false], [2, true]]);
  assert.equal(peekChatState(), drawn, 'nothing is drawn for nobody');
  assert.equal(holds.at(-1) ?? false, false);

  // The network changes and the old link is dead.
  desk.mute = true;
  app.checkLive();
  assert.equal(holds.at(-1), true);
  pass(8000);
  desk.mute = false;
  pass(1000);
  assert.equal(desk.sockets.length, n + 1);
  socket().accept();
  assert.equal(asked('watch'), 2, 'the new link is told as well');
  assert.equal(holds.at(-1), false, 'and the phone sleeps again');
  const good = desk.sockets.length;
  app.checkLive();
  assert.equal(holds.at(-1), false, 'a link that answers is left alone');
  assert.equal(desk.sockets.length, good);

  // The computer goes to sleep: tried for a minute, then only when asked.
  socket().drop();
  for (let i = 0; i < 30; i += 1) {
    pass(5000);
    if (socket().readyState === 0) socket().drop();
  }
  assert.equal(holds.at(-1), false, 'it gives up for now');
  const tried = desk.sockets.length;
  assert.ok(tried - good >= 5 && tried - good <= 12, `tried ${tried - good} times`);
  pass(600_000);
  assert.equal(desk.sockets.length, tried, 'and stays asleep');
  app.checkLive();
  assert.equal(desk.sockets.length, tried + 1);
  socket().accept();
  assert.equal(holds.at(-1), false);

  // Back on the screen everything missed is read, on a link that has it all.
  desk.messages.push(user('u12', 'Off screen'), said('a12', 'Written while hidden.'));
  app.resumeLive();
  assert.equal(desk.sockets.length, tried + 2);
  socket().accept();
  assert.equal(texts().at(-1), 'Written while hidden.');
  const live = asked('watch');
  pass(20_000);
  assert.equal(asked('watch'), live);
  app.keepLinked(null);
}

// Another computer, paired in the middle of a reply: nothing of the last one
// comes along.
{
  app.resumeLive();
  socket().accept();
  begin();
  words('Half a rep');
  await app.adoptTicket(encodeTicket({ url: 'ws://10.0.0.9:4777', token: TOKEN, project: DIR }));
  pass(500);
  assert.deepEqual(peekChatState().sessions, []);
}

// ---- Two ways in ------------------------------------------------------------

const WIFI = 'ws://10.0.0.2:4777';
const relayAt = (host) => `wss://${host}/v1/phone/${'ab'.repeat(32)}`;
const RELAY = relayAt('conn.example.com');
// The app as it starts on a phone that has kept `ticket`, or as it starts
// again on whatever the last one kept.
let copies = 0;
async function phone(ticket) {
  desk.sockets.length = 0;
  if (ticket) globalThis.__kept.set('conn.phone.ticket', encodeTicket({ url: WIFI, token: TOKEN, project: DIR, ...ticket }));
  copies += 1;
  const it = await import(`${pathToFileURL(join(out, 'app.mjs')).href}?${copies}`);
  const said = [];
  it.onLink((next) => said.push(next.online ? 'online' : next.reason));
  said.length = 0;
  it.connectLive();
  await soon();
  return { it, said };
}
const openQuiet = () => {
  socket().readyState = 1;
  socket().onopen();
};

// Without a server the Wi-Fi address is the only one, with no short limit.
{
  const { it, said } = await phone({});
  pass(4000);
  assert.deepEqual(dialled(), [WIFI], 'a slow address is waited for');
  socket().drop();
  assert.deepEqual(said, ['Can’t reach Conn. Is it open on your computer?']);
  pass(1000);
  assert.deepEqual(dialled(), [WIFI, WIFI]);
  openQuiet();
  pass(5000);
  assert.match(said.at(-1), /^Update Conn/);
  it.pauseLive();
}

// The Wi-Fi gives no answer: the server's way is tried at once, and nothing
// is said in between.
{
  const { it, said } = await phone({ relay: RELAY });
  assert.deepEqual(dialled(), [WIFI], 'the Wi-Fi goes first');
  pass(2400);
  assert.equal(desk.sockets.length, 1);
  pass(100);
  assert.deepEqual(dialled(), [WIFI, RELAY]);
  assert.deepEqual(said, []);
  // Android opens a socket that was closed while it was connecting.
  desk.sockets[0].readyState = 1;
  desk.sockets[0].onopen();
  assert.equal(desk.sockets[0].readyState, 3, 'a late Wi-Fi socket is not left open');
  socket().accept();
  assert.deepEqual(said, ['online']);
  assert.equal(it.linkInfo().through, 'conn.example.com');

  // A drop goes back the way that worked, then the other.
  socket().drop();
  assert.match(said.at(-1), /^Reconnecting/);
  pass(1000);
  assert.deepEqual(dialled().slice(2), [RELAY]);
  socket().drop();
  assert.deepEqual(dialled().slice(2), [RELAY, WIFI]);
  // Both failed, so the next round waits.
  socket().drop();
  assert.equal(desk.sockets.length, 4);
  pass(2000);
  assert.deepEqual(dialled().slice(4), [RELAY]);
  // The server's way gets ten seconds, hello included.
  openQuiet();
  pass(9900);
  assert.equal(desk.sockets.length, 5);
  pass(100);
  assert.deepEqual(dialled().slice(4), [RELAY, WIFI]);
  socket().accept();
  assert.equal(it.linkInfo().through, null, 'and the link is direct again');
  it.pauseLive();
}

// The Wi-Fi fails in other ways: refused, closed, or open with no hello.
for (const fail of [
  () => socket().onerror(),
  () => socket().drop(),
  () => { openQuiet(); pass(5000); },
  () => { openQuiet(); socket().onmessage({ data: '{"op":"reject","reason":"auth"}' }); },
]) {
  const { it, said } = await phone({ relay: RELAY });
  fail();
  assert.deepEqual(dialled(), [WIFI, RELAY]);
  assert.deepEqual(said, []);
  socket().accept();
  assert.deepEqual(said, ['online']);
  // What went wrong before the link came up is not held against it.
  socket().drop();
  assert.match(said.at(-1), /^Reconnecting/);
  pass(1000);
  assert.deepEqual(dialled(), [WIFI, RELAY, RELAY]);
  it.pauseLive();
}

// Both ways fail on a phone that never linked. A server that opens and says
// nothing is not taken for an old Conn.
{
  const { it, said } = await phone({ relay: RELAY });
  socket().drop();
  openQuiet();
  pass(10_000);
  assert.deepEqual(said, ['Can’t reach Conn. Is it open on your computer?']);
  assert.equal(desk.sockets.length, 2);
  pass(1000);
  assert.deepEqual(dialled(), [WIFI, RELAY, WIFI]);
  it.pauseLive();
}

// A token both ways refuse ends in being asked to scan, with no more tries.
{
  const { it, said } = await phone({ relay: RELAY });
  for (let i = 0; i < 2; i += 1) {
    openQuiet();
    socket().onmessage({ data: '{"op":"reject","reason":"auth"}' });
  }
  pass(60_000);
  assert.equal(desk.sockets.length, 2);
  assert.equal(said.length, 1);
  assert.match(said[0], /Scan the code again/);
  it.pauseLive();
}

// Coming back to the app uses the server's way for ten minutes, then looks
// for the Wi-Fi again, without a word.
{
  const { it, said } = await phone({ relay: RELAY });
  socket().drop();
  socket().accept();
  said.length = 0;
  it.pauseLive();
  pass(300_000);
  it.resumeLive();
  assert.deepEqual(dialled().slice(2), [RELAY]);
  socket().accept();
  it.pauseLive();
  pass(301_000);
  it.resumeLive();
  assert.deepEqual(dialled().slice(3), [WIFI]);
  pass(2500);
  assert.deepEqual(dialled().slice(3), [WIFI, RELAY], 'still away');
  socket().accept();
  assert.deepEqual(said, [], 'looking for the Wi-Fi is not announced');
  it.pauseLive();
  pass(601_000);
  it.resumeLive();
  socket().accept();
  assert.equal(socket().url, WIFI);
  assert.equal(it.linkInfo().through, null, 'home again');
  it.pauseLive();
}

// The computer names its server on a link that is up. Nothing on the screen
// moves, and the phone still knows it after a restart.
{
  let { it, said } = await phone({});
  socket().accept();
  const told = said.length;
  const state = it.peekChatState();
  const frames = desk.got.length;
  const push = async (relay) => { socket().push({ op: 'away', relay }); await soon(); };
  await push(RELAY);
  await push('https://conn.example.com/');
  await push(7);
  assert.equal(desk.sockets.length, 1, 'the link stays');
  assert.equal(said.length, told);
  assert.equal(it.peekChatState(), state, 'the chats are left alone');
  assert.equal(desk.got.length, frames, 'nothing is asked for again');
  // A pushed folder never names the server, and does not take it away.
  socket().push({ op: 'ticket', ticket: encodeTicket({ url: WIFI, token: TOKEN, project: '/home/me/other' }) });
  await soon();
  it.pauseLive();
  ({ it, said } = await phone());
  assert.equal(it.linkInfo().folder, 'other');
  socket().drop();
  assert.deepEqual(dialled(), [WIFI, RELAY]);
  socket().accept();
  await push(null);
  assert.equal(desk.sockets.length, 2, 'a link through the server is not cut by its end');
  assert.equal(it.linkInfo().through, 'conn.example.com');
  socket().drop();
  pass(1000);
  assert.deepEqual(dialled().slice(2), [WIFI]);
  it.pauseLive();
  ({ it, said } = await phone());
  socket().drop();
  assert.deepEqual(dialled(), [WIFI], 'null is kept too');
  it.pauseLive();
}

// The computer's Wi-Fi address changed while the phone was away. Told so over
// the server's way, the phone finds it on the Wi-Fi again, also after a
// restart. On the Wi-Fi itself the address that worked is kept.
{
  const MOVED = 'ws://10.0.0.77:4777';
  const moved = () => socket().push({ op: 'ticket', ticket: encodeTicket({ url: MOVED, token: TOKEN, project: DIR }) });
  let { it } = await phone({ relay: RELAY });
  socket().drop();
  socket().accept();
  moved();
  await soon();
  assert.equal(desk.sockets.length, 2, 'the link stays');
  it.pauseLive();
  ({ it } = await phone());
  assert.deepEqual(dialled(), [MOVED]);
  socket().drop();
  assert.deepEqual(dialled(), [MOVED, RELAY], 'and the server is still known');
  it.pauseLive();
  ({ it } = await phone({ relay: RELAY }));
  socket().accept();
  moved();
  await soon();
  it.pauseLive();
  ({ it } = await phone());
  assert.deepEqual(dialled(), [WIFI]);
  it.pauseLive();
}

// The same code scanned again with another server in it.
{
  let { it } = await phone({ relay: RELAY });
  socket().accept();
  const other = relayAt('other.example.com');
  await it.adoptTicket(encodeTicket({ url: WIFI, token: TOKEN, project: DIR, relay: other }));
  assert.equal(desk.sockets.length, 1, 'a link that is up stays');
  it.pauseLive();
  ({ it } = await phone());
  socket().drop();
  assert.deepEqual(dialled(), [WIFI, other]);
  it.pauseLive();
}

rmSync(out, { recursive: true, force: true });
console.log('link-check ok');
process.exit(0);
