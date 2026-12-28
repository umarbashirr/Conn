/* The phone's update check (src/update.ts): what it finds in the release
   feed, when it looks again, and what Later and Update do. No network. */
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import assert from 'assert';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(tmpdir(), 'conn-phone-update-'));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'rn.js'), `
export const Platform = { OS: 'android' };
export const AppState = { addEventListener: (_, cb) => { globalThis.toState = cb; return { remove() { globalThis.toState = null; } }; } };
export const Linking = { openURL: async (url) => { globalThis.opened.push(url); if (globalThis.refuse) throw new Error('no browser'); } };
`);
writeFileSync(join(out, 'store.js'), `
const mem = new Map();
export default { getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => { mem.set(k, v); } };
`);
writeFileSync(join(out, 'react.js'), 'export const useSyncExternalStore = (_, get) => get();\n');

const entry = (tag, items) => `<entry><id>tag:github.com,2008:Repository/1/${tag}</id>
<content type="html">&lt;ul&gt;${items.map((i) => `&lt;li&gt;${i}&lt;/li&gt;`).join('')}&lt;/ul&gt;</content></entry>`;
const feed = (...entries) => `<?xml version="1.0"?><feed>${entries.join('')}</feed>`;

let now = Date.parse('2030-01-01T10:00:00Z');
Date.now = () => now;
const MIN = 60_000;
globalThis.opened = [];
let answer = '';
let asked = 0;
globalThis.fetch = async () => {
  asked += 1;
  if (answer === null) throw new Error('offline');
  return { ok: answer !== 429, status: answer === 429 ? 429 : 200, text: async () => answer };
};
const settle = () => new Promise((r) => setTimeout(r, 5));

try {
  await build({
    entryPoints: [join(root, 'src/update.ts')],
    outfile: join(out, 'update.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'error',
    alias: { 'react-native': join(out, 'rn.js'), '@react-native-async-storage/async-storage': join(out, 'store.js'), react: join(out, 'react.js') },
  });
  const { APP_VERSION, checkForUpdate, getUpdate, later, startUpdateChecks, useUpdate } = await import(pathToFileURL(join(out, 'update.mjs')));

  answer = feed(entry('v99.0.0', ['A desktop release']), entry(`mobile-v${APP_VERSION}`, ['This one']));
  const stop = startUpdateChecks();
  await settle();
  assert.equal(asked, 1, 'it looks when it opens');
  assert.equal(useUpdate().found, null, 'a desktop release and its own version are not updates');

  globalThis.toState('active');
  await settle();
  assert.equal(asked, 1, 'coming straight back does not ask again');

  answer = feed(entry('mobile-v98.0.0', ['Older']), entry('mobile-v98.1.0', ['Faster chats. And more words.', 'Bots &amp;amp; bits']));
  now += 31 * MIN;
  globalThis.toState('active');
  await settle();
  assert.equal(asked, 2, 'after half an hour it does');
  const { found, shown } = useUpdate();
  assert.equal(found.version, '98.1.0', 'the newest one, not the first one');
  assert.equal(shown, true);
  assert.deepEqual(found.highlights, ['Faster chats', 'Bots & bits']);

  getUpdate();
  assert.deepEqual(globalThis.opened, ['https://github.com/umarbashirr/Conn/releases/download/mobile-v98.1.0/conn-mobile-98.1.0.apk']);
  globalThis.refuse = true;
  getUpdate();
  await settle();
  assert.match(globalThis.opened.at(-1), /releases\/tag\/mobile-v98\.1\.0$/, 'the release page when the file will not open');

  later();
  assert.equal(useUpdate().shown, false, 'Later puts the card away');
  await checkForUpdate();
  assert.equal(useUpdate().shown, false, 'and it stays away that day');
  assert.equal(useUpdate().found.version, '98.1.0', 'but You still offers it');
  now += 25 * 60 * MIN;
  await checkForUpdate();
  assert.equal(useUpdate().shown, true, 'it is back the next day');

  later();
  answer = feed(entry('mobile-v98.2.0', ['Newer still']));
  await checkForUpdate();
  assert.equal(useUpdate().shown, true, 'Later was for that version only');

  for (const bad of [null, 429]) {
    answer = bad;
    await checkForUpdate();
    assert.equal(useUpdate().failed, true);
    assert.equal(useUpdate().found.version, '98.2.0', 'a check that failed forgets nothing');
  }
  now += 6 * MIN;
  answer = feed();
  const before = asked;
  globalThis.toState('active');
  await settle();
  assert.equal(asked, before + 1, 'a check that failed is tried again after five minutes');
  stop();
  assert.equal(globalThis.toState, null);
  console.log('PASS the phone finds a newer Conn, says so, and lets it be put off');
} finally {
  rmSync(out, { recursive: true, force: true });
}
