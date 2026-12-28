// A conn://gate link can come from any page, message or app. Opening one must
// not move this phone to another computer: the person is shown where it leads
// and nothing happens unless they say so. Drives App.tsx itself, with the
// platform behind it replaced.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'scripts', '.pair-link-check-out');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const stubs = {
  react: `export const useEffect = (run) => { globalThis.phone.effects.push(run); };
export const useState = (v) => [v, () => {}];
export const useSyncExternalStore = (_s, read) => read();
export default { useEffect, useState, useSyncExternalStore };`,
  'react/jsx-runtime': 'export const jsx = () => null; export const jsxs = jsx; export const Fragment = null;',
  'react-native': `const phone = globalThis.phone;
export const Linking = {
  getInitialURL: async () => phone.initial,
  addEventListener: (_n, cb) => { phone.open = (url) => cb({ url }); return { remove() {} }; },
};
export const Alert = { alert: (title, message, buttons, options) => { phone.alerts.push({ title, message, buttons, options }); } };
export const AppState = { addEventListener: () => ({ remove() {} }) };
export const Platform = { OS: 'android', select: (s) => s.android ?? s.default };
export const View = null;`,
  '@react-native-async-storage/async-storage': `const { store } = globalThis.phone;
export default {
  getItem: async (k) => store.get(k) ?? null,
  setItem: async (k, v) => { store.set(k, v); },
  removeItem: async (k) => { store.delete(k); },
};`,
  'expo-secure-store': `const { store } = globalThis.phone;
export const isAvailableAsync = async () => true;
export const getItemAsync = async (k) => store.get(\`secure:\${k}\`) ?? null;
export const setItemAsync = async (k, v) => { store.set(\`secure:\${k}\`, v); };
export const deleteItemAsync = async (k) => { store.delete(\`secure:\${k}\`); };`,
  'expo-status-bar': 'export const StatusBar = null;',
  'react-native-safe-area-context': 'export const SafeAreaProvider = null;',
  shell: 'export const Shell = null;',
  extras: 'export const startLinkExtras = () => {};',
  watch: 'export const startWatch = () => {}; export const openTapped = () => {};',
  fixtures: 'export const startFixtures = () => {};',
  zinc: 'export const useScheme = () => "dark"; export const zinc = {};',
};
const at = (name) => join(outDir, `${name.replace(/\W/g, '_')}.mjs`);
for (const [name, text] of Object.entries(stubs)) writeFileSync(at(name), text);
const local = { './src/screens/Shell': 'shell', './src/link-extras': 'extras', './src/watch': 'watch', './src/fixtures': 'fixtures', './src/theme/zinc': 'zinc' };

await build({
  entryPoints: [join(root, 'App.tsx')],
  outfile: join(outDir, 'app.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  jsx: 'automatic',
  define: { __DEV__: 'false' },
  plugins: [{
    name: 'platform',
    setup(b) {
      b.onResolve({ filter: /.*/ }, ({ path }) => {
        const name = local[path] ?? path;
        return Object.hasOwn(stubs, name) ? { path: at(name) } : undefined;
      });
    },
  }],
});

class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static dialled = [];
  readyState = 0;
  constructor(url) { Socket.dialled.push(url); }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = Socket;

const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => { setImmediate(r); }); };
const ticket = (host, extra = {}) => `conn://gate?${new URLSearchParams({ url: `ws://${host}:4777`, token: 'tok', project: '/work/shop', ...extra })}`;
const mine = ticket('192.168.1.5');
const theirs = ticket('203.0.113.9');
let loads = 0;
async function phone({ paired = null, initial = null } = {}) {
  Socket.dialled = [];
  const it = { effects: [], alerts: [], initial, store: new Map(paired ? [['secure:conn.phone.ticket', paired]] : []) };
  globalThis.phone = it;
  // The stubs read globalThis.phone as they load, so each phone is a copy.
  loads += 1;
  const copy = join(outDir, `app-${loads}.mjs`);
  copyFileSync(join(outDir, 'app.mjs'), copy);
  const { default: App } = await import(pathToFileURL(copy).href);
  App();
  for (const run of it.effects) run();
  await settle();
  return it;
}
const saved = (it) => it.store.get('secure:conn.phone.ticket') ?? null;

for (const [name, open] of [
  ['a paired phone is sent a link', async () => { const it = await phone({ paired: mine }); it.open(theirs); await settle(); return [it, mine]; }],
  ['a paired phone is started by a link', async () => [await phone({ paired: mine, initial: theirs }), mine]],
  ['a phone with no computer is started by a link', async () => [await phone({ initial: theirs }), null]],
]) {
  const [it, before] = await open();
  assert.equal(saved(it), before, `${name}: the pairing changed with no question`);
  assert.ok(!Socket.dialled.some((url) => url.includes('203.0.113.9')), `${name}: the phone dialled the link's address`);
  assert.equal(it.alerts.length, 1, `${name}: one question`);
  const { title, message, buttons, options } = it.alerts[0];
  assert.ok(`${title} ${message}`.includes('203.0.113.9:4777'), 'the question shows the address');
  assert.equal(buttons[0].style, 'cancel', 'cancel comes first');
  assert.equal(options.cancelable, true, 'a tap outside is a cancel');
  buttons[0].onPress?.();
  await settle();
  assert.equal(saved(it), before, `${name}: cancel changes nothing`);
  buttons[1].onPress();
  await settle();
  assert.equal(saved(it), theirs, `${name}: saying yes pairs`);
  assert.ok(Socket.dialled.some((url) => url.includes('203.0.113.9')));
}

// The way through a server is a second address, and is shown too.
{
  const it = await phone({ paired: mine });
  it.open(ticket('192.168.1.5', { relay: `wss://relay.evil.example/v1/phone/${'a'.repeat(64)}` }));
  await settle();
  assert.ok(it.alerts[0].message.includes('relay.evil.example'), 'the server is named');
  assert.equal(saved(it), mine);
}
// Anything that is not a pairing link is nothing to ask about.
{
  const it = await phone({ paired: mine });
  for (const url of ['conn://other', 'https://example.com', 'conn://gate?url=x']) it.open(url);
  await settle();
  assert.equal(it.alerts.length, 0);
  assert.equal(saved(it), mine);
}

console.log('pair-link-check ok');
process.exit(0);
