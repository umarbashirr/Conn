/* Live proof of the update card, in a hidden Conn: a release lands while Conn
   is open, the card says so by itself, and one button takes it to the restart.
   GitHub is a stand-in inside the app, and nothing is installed.

     npx vite build && node scripts/update-card-live.mjs [folder for screenshots] */
import path from 'node:path';
import { boot, stop, evaluate, click, shot } from '../.claude/skills/verify/drive.mjs';

const shots = process.argv[2] || '/tmp/verify-evidence';
const s = await boot({});
const js = (code) => evaluate(s, code, { awaitPromise: true });
const main = (code) => evaluate(s, code, { main: true, awaitPromise: true });
const until = async (what, test, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await test()) return;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  throw new Error(`timed out waiting for ${what}`);
};
let failed = 0;
const say = (ok, line, more = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${line}${ok || !more ? '' : ` (${more})`}`); if (!ok) failed += 1; };
const phase = () => js(`document.querySelector('[data-slot=update-card]')?.dataset.phase || ''`);
const card = () => js(`document.querySelector('[data-slot=update-card]')?.innerText || ''`);
const snap = (name) => shot(s, path.join(shots, `update-${name}.png`));

try {
  // This checkout stands in for an installed .deb. Its install is a stub: no
  // password prompt, no apt.
  await main(`(() => {
    const https = req('https'); const { Readable } = req('stream'); const crypto = req('crypto');
    const bytes = Buffer.alloc(6 * 1048576, 7);
    const real = https.get;
    globalThis.__release = null; globalThis.__breakDownload = true;
    https.get = (url, opts, cb) => {
      const href = String(url); const done = typeof opts === 'function' ? opts : cb;
      const answer = (status, stream, headers = {}) => {
        const r = { on() { return r; }, setTimeout() { return r; }, destroy() {} };
        setTimeout(() => done(Object.assign(stream, { statusCode: status, headers })), 20); return r;
      };
      if (/^https:..github.com.*releases\\/latest$/.test(href)) {
        return answer(302, Readable.from([]), { location: 'https://github.com/x/releases/tag/' + (globalThis.__release?.tag_name || 'v0.0.1') });
      }
      if (/releases\\/latest$/.test(href)) return answer(200, Readable.from([JSON.stringify(globalThis.__release || { tag_name: 'v0.0.1', assets: [] })]));
      if (/conn-test\\.deb$/.test(href)) {
        const bad = globalThis.__breakDownload;
        return answer(200, Readable.from((async function* () {
          for (let i = 0; i < bytes.length; i += 262144) { await new Promise((r) => setTimeout(r, 90)); yield bad ? Buffer.alloc(262144, 1) : bytes.subarray(i, i + 262144); }
        })(), { objectMode: false }));
      }
      return real(url, opts, cb);
    };
    Object.defineProperty(electron.app, 'isPackaged', { value: true });
    req('./updates').Updates.prototype.install = async function () {
      await new Promise((r) => setTimeout(r, 1500));
      this.restart = { ready: true, installed: '9.9.0', running: electron.app.getVersion(), kind: 'deb' };
      this.emit('changed', this.snapshot());
      return { ok: true, action: 'installed' };
    };
    electron.Notification.prototype.show = function () { globalThis.__note = this; };
    globalThis.__made = { tag_name: 'v9.9.0', name: 'Conn 9.9.0', html_url: 'https://github.com/x', published_at: '2026-12-28T00:00:00Z',
      body: '## Install\\n\\n**Not this**\\n\\n## In this version\\n\\n**Chats no longer mix**\\n\\n- a\\n\\n**Updates in one click**\\n\\n- b\\n\\n**Webhooks wake a teammate**\\n',
      assets: [{ name: 'conn-test.deb', size: bytes.length, browser_download_url: 'https://github.com/x/conn-test.deb', digest: 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex') }] };
  })()`);
  // The first joins the check Conn started at launch, which asked the real one.
  await js('window.conn.updates.check()');
  await js('window.conn.updates.check()');
  say(!(await js(`!!document.querySelector('[data-slot=update-button]')`)), 'nothing shows while Conn is up to date');

  // The release lands. Conn hears of it on its own half hour later.
  await main(`(() => { globalThis.__release = globalThis.__made; const now = Date.now; const w = electron.BrowserWindow.getAllWindows().find((x) => x.listenerCount('focus') > 1); w.isFocused = () => false; Date.now = () => now() + 31 * 60 * 1000;
    electron.BrowserWindow.getAllWindows().find((w) => w.listenerCount('focus') > 1).emit('focus'); })()`);
  await until('the card', async () => (await phase()) === 'offer').catch(() => {});
  const text = await card();
  say(/Conn 9\.9\.0 is out/.test(text), 'the card comes up by itself');
  say(/Chats no longer mix[^]*Updates in one click[^]*Webhooks wake a teammate/.test(text) && !text.includes('Not this'), 'and says what is new', text);
  await new Promise((r) => { setTimeout(r, 400); });
  await snap('1-offer');
  const note = await main(`globalThis.__note ? globalThis.__note.title + ' | ' + globalThis.__note.body : ''`);
  say(/^Conn 9\.9\.0 is out \| Chats no longer mix/.test(note), 'the system says it too when Conn is not in front', note);

  await click(s, 'Later');
  say((await phase()) === '' && await js(`!!document.querySelector('[data-slot=update-button]')`), 'Later puts the card away and leaves the button');
  await js('window.conn.updates.check()');
  await new Promise((r) => { setTimeout(r, 400); });
  say((await phase()) === '', 'and it stays away the same day');
  await snap('2-button');
  await main(`globalThis.__note.emit('click')`);
  await until('the card from the notification', async () => (await phase()) === 'offer').catch(() => {});
  say((await phase()) === 'offer', 'clicking the notification opens the card');

  await click(s, 'Update now');
  await until('the bad file to be refused', async () => (await phase()) === 'failed');
  say(/not the file GitHub lists/.test(await card()), 'a wrong file is refused, and the card says so');
  await snap('3-failed');
  await main('globalThis.__breakDownload = false');
  // The page keeps the record: a look from out here can take longer than a step lasts.
  await js(`(() => {
    window.__seen = [];
    setInterval(() => {
      const el = document.querySelector('[data-slot=update-card]');
      const now = [el?.dataset.phase || 'none', /\\d+%/.exec(el?.innerText || '')?.[0]].filter(Boolean).join(' ');
      if (window.__seen.at(-1) !== now) window.__seen.push(now);
    }, 20);
  })()`);
  await click(s, 'Try again');
  await until('the download under way', async () => /\d%/.test(await card()), 1500).catch(() => {});
  await snap('4-downloading');
  await until('the restart', async () => (await phase()) === 'ready');
  const seen = await js('window.__seen');
  const steps = [...new Set(seen.map((v) => v.split(' ')[0]).filter((v) => v !== 'failed'))].join(' ');
  say(seen.filter((v) => /^downloading [1-9]\d?%$/.test(v)).length > 3, 'the download shows how far it is', seen.join(', '));
  say(steps === 'downloading installing ready', 'it goes on to install without another click', steps);
  say(/Restart/.test(await js(`document.querySelector('[data-slot=update-pill]')?.innerText || ''`)), 'and the button in the header says so too');
  await snap('5-ready');
  say(/Restart now/.test(await card()), 'and ends on Restart now');
} catch (e) {
  say(false, e.message, '');
  await snap('stuck').catch(() => {});
} finally {
  await stop(s);
}
process.exit(failed ? 1 : 0);
