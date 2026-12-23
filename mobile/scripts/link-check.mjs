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
export default { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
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
  alias: { 'react-native': nothing, '@react-native-async-storage/async-storage': nothing, '@expo/vector-icons': nothing },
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
  constructor() {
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

rmSync(out, { recursive: true, force: true });
console.log('link-check ok');
process.exit(0);
