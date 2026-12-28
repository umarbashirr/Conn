// Live proof that the phone starts a chat on the agent the person uses and
// moves a started chat to another of that agent's models:
//
//   npx vite build && node scripts/phone-agent-model-live.mjs
//
// The phone is the app's own store and link code (mobile/src). The desktop is
// a hidden Conn whose Copilot is scripts/mock-acp-cli.js, which says in every
// reply which model it is on. No account is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobile = path.join(root, 'mobile');
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { build } = createRequire(path.join(mobile, 'package.json'))('esbuild');
const began = Date.now();
const pass = (what) => console.log(`PASS ${what} (${((Date.now() - began) / 1000).toFixed(0)}s)`);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, test, ms = 12000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const got = await test();
    if (got) return got;
  }
  throw new Error(`timed out waiting for ${what}`);
};

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-agent-model-'));
const stub = (name, text) => { fs.writeFileSync(path.join(out, name), text); return path.join(out, name); };

// ---- The Copilot stand-in ------------------------------------------------------
const bin = path.join(out, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'copilot'), `#!/bin/sh
MOCK_ACP_CONFIG=1 exec '${process.execPath}' '${path.join(root, 'scripts/mock-acp-cli.js')}' "$@"
`, { mode: 0o755 });

// ---- The phone ---------------------------------------------------------------
globalThis.phoneKept = new Map();
const nothing = stub('nothing.mjs', `
export const Platform = { OS: 'android', select: (m) => m.android ?? m.default };
export const StyleSheet = { create: (s) => s };
export const Appearance = { getColorScheme: () => 'dark', addChangeListener: () => ({ remove() {} }) };
export const View = null, Text = null, Pressable = null, Image = null, Ionicons = null, MarkdownText = null, takePhotos = null;
export const isAvailableAsync = async () => false;
const m = globalThis.phoneKept;
export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } };`);
await build({
  stdin: { contents: "export * from './src/chat'; export * from './src/conn-live'; export * from './src/extras'; export { startLinkExtras } from './src/link-extras'; export { preferStart as pickStart } from './src/model';", resolveDir: mobile, loader: 'ts' },
  outfile: path.join(out, 'phone.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  logLevel: 'error',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  alias: { 'react-native': nothing, '@react-native-async-storage/async-storage': nothing, 'expo-secure-store': nothing, '@expo/vector-icons': nothing },
  plugins: [{ name: 'stubs', setup: (b) => { b.onResolve({ filter: /^\.\/(photos|markdown-text)$/ }, () => ({ path: nothing })); } }],
});
globalThis.WebSocket = class extends WebSocket {
  constructor(url) { super(url, { origin: `http://${new URL(url).host}` }); }
};

const driver = path.join(root, '.claude/skills/verify/drive.mjs');
const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: '0' };
const boot = execFileSync(process.execPath, [driver, 'boot', '--claude', '--root', root], { encoding: 'utf8', env });
const session = /^session (.+)$/m.exec(boot)[1];
const js = (code) => JSON.parse(execFileSync(process.execPath, [driver, 'js', '--session', session, `Promise.resolve(${code}).then((v) => JSON.stringify(v ?? null))`], { encoding: 'utf8' }));
try {
  // The person uses Copilot here.
  js(`window.conn.settings.set({ copilot: { binary: ${JSON.stringify(path.join(bin, 'copilot'))} } })`);
  // Every CLI on this machine is asked, which is slow: Copilot's answer is enough.
  js('(window.conn.agent.recheck(false), 1)');
  await until('Copilot and its models', () => js("window.conn.agent.models('main')").models.some((m) => m.provider === 'copilot' && m.value === 'mock-2'), 12000);
  // The stand-in API lists no models, so two are typed by hand, as for a proxy.
  js(`(async () => { for (const [m, on] of [['opus', 'claude'], ['sonnet', 'claude'], ['mock-1', 'copilot']]) await window.conn.agent.setModel('main', m, on); return 1; })()`);

  const app = await import(pathToFileURL(path.join(out, 'phone.mjs')).href);
  let link = {};
  app.onLink((next) => { link = next; });
  app.startLinkExtras();
  app.connectLive();
  await wait(100);
  assert.equal(await app.adoptTicket(js('window.conn.phone.card()').ticket), true);
  await until('the link', () => link.online);
  const folder = await until('the folders', () => app.peekChatState().folders?.[0] ?? app.peekChatState().sessions[0] ?? (link.online && { dir: null }));
  let extras = app.EMPTY_EXTRAS;
  const read = () => { extras = app.peekExtras(); return extras; };
  await until('the agents', () => read().agents.includes('copilot'));
  assert.equal(extras.agent, 'copilot');
  assert.equal(extras.starts.copilot, 'Zen/Mock One');
  assert.ok(extras.models.copilot.includes('Zen/Mock Two'), extras.models.copilot.join());
  pass('the phone is told the agents here, the one in use, and its models');

  const act = app.extrasActions();
  const items = (id) => app.peekChatState().itemsBySession[id] ?? [];
  const said = (id) => items(id).filter((i) => i.kind === 'assistant').map((i) => i.text);
  const say = async (id, text) => {
    const had = said(id).length;
    app.chat.setDraft(text);
    app.chat.send();
    await until(`a reply to ${text}`, () => said(id).length > had && !app.peekChatState().running[id]);
    return said(id).at(-1);
  };
  const row = (id) => app.peekChatState().sessions.find((s) => s.id === id);

  app.chat.newChat(folder.dir ?? undefined);
  const id = app.peekChatState().activeId;
  const first = await say(id, 'hi');
  assert.match(first, /^model=mock-1 /, `Copilot answered, not another agent: ${first}`);
  assert.equal(row(id).provider, 'copilot');
  pass('a new chat with nothing picked starts on Copilot');

  await act.loadModel(id);
  assert.equal(read().chatModels[id].provider, 'copilot');
  await act.setModel(id, 'Zen/Mock Two');
  assert.deepEqual(read().chatModels[id], { provider: 'copilot', name: 'Zen/Mock Two' });
  assert.match(await say(id, 'again'), /^model=mock-2 /);
  pass('the running chat answers on the model picked on the phone');

  assert.equal(js("window.conn.agent.models('main')").current, 'mock-1', 'what new chats here start on did not move');
  await act.setModel(id, 'No such model');
  assert.equal(read().chatModels[id].name, 'Zen/Mock Two');
  assert.ok(items(id).some((i) => i.error && /not one of this chat's models/.test(i.text)));
  assert.match(await say(id, 'still'), /^model=mock-2 /);
  pass('a model the agent does not have is refused, and the chat stays where it was');

  app.chat.newChat(folder.dir ?? undefined);
  const claude = app.peekChatState().activeId;
  assert.notEqual(claude, id);
  app.pickStart(claude, { provider: 'claude', agent: true });
  assert.equal(await say(claude, 'say: From Claude'), 'From Claude');
  assert.equal(row(claude).provider, 'claude');
  assert.equal(read().agent, 'claude');
  await act.loadModel(claude);
  assert.equal(read().chatModels[claude].provider, 'claude');
  // The list its session taught the computer has better names by now.
  const other = read().models.claude.find((name) => /opus/i.test(name));
  assert.notEqual(read().chatModels[claude].name, other);
  await act.setModel(claude, other);
  assert.match(read().chatModels[claude].name, /opus/i);
  assert.ok(read().models.claude.includes(read().chatModels[claude].name), 'the sheet can tick it');
  assert.equal(await say(claude, 'say: Still Claude'), 'Still Claude');
  pass('another agent can be picked for a new chat, is kept for the next, and its model moves too');

  // A chat the window holds, started and written in there.
  js("(window.__sid = null, window.conn.agent.onReady((r) => { if (r.provider === 'copilot') window.__sid = r.sessionId; }), 1)");
  execFileSync(process.execPath, [driver, 'do', '--session', session], { input: `
js "window.conn.agent.setModel('main', 'mock-1', 'copilot').then(() => 1)"
click "css=#composer [contenteditable=true]"
type "from the window" --enter
until "document.body.innerText.includes('model=mock-1')"
`, encoding: 'utf8' });
  const sid = await until('its session', () => js('window.__sid'));
  const moved = await app.request('chatModel', { chat: `h:copilot:${sid}`, session: sid, provider: 'copilot', model: 'mock-2' });
  assert.deepEqual([moved.ok, moved.provider, moved.model], [true, 'copilot', 'mock-2']);
  await until('the window to show it', () => js("document.querySelector('#composer')?.innerText.includes('Mock Two') || document.body.innerText.includes('Zen/Mock Two')"));
  execFileSync(process.execPath, [driver, 'do', '--session', session], { input: `
click "css=#composer [contenteditable=true]"
type "and again" --enter
until "document.body.innerText.includes('model=mock-2')"
shot --out /tmp/verify-evidence/phone-moved-model.png
`, encoding: 'utf8' });
  pass('a chat open in the window moves too, and the window says so');
} finally {
  execFileSync(process.execPath, [driver, 'stop', '--session', session]);
  fs.rmSync(out, { recursive: true, force: true });
}
process.exit(0);
