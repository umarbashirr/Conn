// Live proof that phone apps and desktops of different versions go on working
// together, on the Wi-Fi and through a Conn server:
//
//   node scripts/phone-versions-live.mjs [--phone <checkout>] [--root <checkout>] [--server <checkout>]
//
// The phone is the app's own link code (mobile/src/conn-live.ts) from the
// --phone checkout, with a socket that names its origin as React Native's
// does. The desktop is a hidden Conn from --root and the server is --server's.
// Each defaults to this checkout. An old one needs its files (git archive), a
// link to node_modules, and `npx vite build` for the desktop.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (name) => path.resolve(process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : here);
const [phoneRoot, root, serverRoot] = [at('--phone'), at('--root'), at('--server')];
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { build } = createRequire(path.join(here, 'mobile', 'package.json'))('esbuild');
const { startServer } = require(path.join(serverRoot, 'server', 'index.js'));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const got = await test();
    if (got) return got;
  }
  throw new Error(`timed out waiting for ${what}`);
};

// ---- The phone ---------------------------------------------------------------
const kept = globalThis.phoneKept = { plain: new Map(), keystore: new Map() };
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-versions-'));
const stub = (name, text) => { fs.writeFileSync(path.join(out, name), text); return path.join(out, name); };
await build({
  entryPoints: [path.join(phoneRoot, 'mobile/src/conn-live.ts')],
  outfile: path.join(out, 'phone.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  alias: {
    '@react-native-async-storage/async-storage': stub('plain.mjs', `const m = globalThis.phoneKept.plain;
export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } };`),
    'expo-secure-store': stub('keystore.mjs', `const m = globalThis.phoneKept.keystore;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1; export const isAvailableAsync = async () => true;
export const getItemAsync = async (k) => m.get(k) ?? null; export const setItemAsync = async (k, v) => { m.set(k, v); }; export const deleteItemAsync = async (k) => { m.delete(k); };`),
  },
});
const dialled = [];
let onWifi = true;
globalThis.WebSocket = class extends WebSocket {
  constructor(url) {
    const to = new URL(url);
    const relayed = to.pathname.startsWith('/v1/phone/');
    super(onWifi || relayed ? url : 'ws://127.0.0.1:1', { origin: `${to.protocol === 'wss:' ? 'https' : 'http'}://${to.host}` });
    dialled.push(this);
  }
};

const driver = path.join(here, '.claude/skills/verify/drive.mjs');
const env = { ...process.env, CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: '0' };
const boot = execFileSync(process.execPath, [driver, 'boot', '--claude', '--root', root], { encoding: 'utf8', env });
const session = /^session (.+)$/m.exec(boot)[1];
const js = (code) => JSON.parse(execFileSync(process.execPath, [driver, 'js', '--session', session, `Promise.resolve(${code}).then((v) => JSON.stringify(v ?? null))`], { encoding: 'utf8' }));
const server = await startServer({ port: 0, host: '127.0.0.1' });
try {
  const app = await import(pathToFileURL(path.join(out, 'phone.mjs')).href);
  const events = [];
  let link = {};
  app.onLink((next) => { link = next; });
  app.attachLive((event) => events.push(event));
  app.connectLive();
  await wait(100);
  assert.equal(await app.adoptTicket(js('window.conn.phone.card()').ticket), true);
  await until('the link', () => link.online);
  assert.equal(link.through, undefined);
  const folder = await until('the folder list', () => events.findLast((e) => e.type === 'catalog' && e.folders.length)?.folders[0]);

  // A chat of the phone's own: a reply, a card and a question.
  const talk = async (chat) => {
    const seen = (test) => until(`an event in ${chat}`, () => events.find((e) => e.session === chat && test(e)));
    const has = (words) => (e) => JSON.stringify(e).includes(words);
    app.routeNewChat(chat, folder.dir);
    app.preferStart(chat, { mode: 'ask' });
    await app.sendTurn(chat, { text: `say: Hello ${chat}`, photos: [] });
    await seen((e) => e.type === 'upsert' && has(`Hello ${chat}`)(e));
    await until('the turn to end', () => events.find((e) => e.session === chat && e.type === 'sent' && e.ok));
    await wait(1500);
    const flag = path.join(out, `made-${chat}`);
    await app.sendTurn(chat, { text: `bash: touch ${flag}`, photos: [] });
    const card = await seen((e) => e.item?.kind === 'perm' && has(flag)(e));
    assert.equal(fs.existsSync(flag), false);
    await app.decidePerm(chat, card.item.id, { kind: 'verdict', verdict: 'allow' });
    await until('the allowed command', () => fs.existsSync(flag));
    await wait(1500);
    const input = { questions: [{ question: 'Which size?', header: 'Size', multiSelect: false, options: [{ label: 'Small', description: '' }, { label: 'Large', description: '' }] }] };
    await app.sendTurn(chat, { text: `tool AskUserQuestion ${JSON.stringify(input)}`, photos: [] });
    const ask = await seen((e) => e.item?.kind === 'perm' && has('Which size?')(e));
    await app.decidePerm(chat, ask.item.id, { kind: 'answers', input: { ...ask.item.input, answers: { 'Which size?': 'Large' } } });
    await seen((e) => e.type === 'decide' && e.itemId === ask.item.id);
    assert.deepEqual(events.filter((e) => e.session === chat && e.item?.error), []);
  };
  await talk('phone-near');
  console.log('PASS on the Wi-Fi: it pairs, a reply comes, a card and a question are answered');

  js(`window.conn.settings.set({ server: { url: 'http://127.0.0.1:${server.port}', key: '', away: true } })`);
  const saved = () => [...kept.plain.values(), ...kept.keystore.values()].join();
  await until('the phone to learn the server', () => saved().includes('relay='));
  await until('the server to take the computer', () => js('window.conn.phone.card()').away === 'ready');
  onWifi = false;
  dialled.at(-1).close();
  await until('the link through the server', () => link.online && link.through);
  await talk('phone-far');
  console.log('PASS through the server: the same, with the Wi-Fi gone and no new scan');
} finally {
  execFileSync(process.execPath, [driver, 'stop', '--session', session]);
  await server.stop();
  fs.rmSync(out, { recursive: true, force: true });
}
process.exit(0);
