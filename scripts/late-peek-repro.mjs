/* A page too busy to be drawn while a teammate's chat peeks at it. The picture
   comes in after peek() stopped waiting, and once left the page at the size it
   was lent: 1280 by 800 in a column a third as wide. In the app, hidden, over
   src/main/browser.js.
     npx vite build && node scripts/late-peek-repro.mjs */
import http from 'node:http';
import { boot, drag, evaluate, invoke, key, stop } from '../.claude/skills/verify/drive.mjs';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Busy</title><h1>Busy</h1>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const s = await boot({ noAgents: true });
const PAGE = "electron.webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://127.0.0.1'))";
const width = () => evaluate(s, `${PAGE}.executeJavaScript('innerWidth')`, { main: true, awaitPromise: true });
const column = () => evaluate(s, "document.querySelector('#paneslot').getBoundingClientRect().width * devicePixelRatio");
try {
  await invoke(s, 'navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  await invoke(s, 'preview', { open: true });
  await sleep(800);
  const { tabs } = await invoke(s, 'tabs').then((t) => (Array.isArray(t) ? { tabs: t } : t));
  const tab = tabs.find((t) => /127\.0\.0\.1/.test(t.url)).id;
  await key(s, 'Ctrl+Shift+B');
  await sleep(500);
  // Busy as it draws, which a hidden page does only once the peek wakes it, and
  // just past the wait, so the picture is late and not lost.
  await evaluate(s, `${PAGE}.executeJavaScript('let n = 0; const draw = () => { for (const end = Date.now() + 1800; Date.now() < end;); if (++n < 3) requestAnimationFrame(draw); }; requestAnimationFrame(draw); 1')`, { main: true, awaitPromise: true });
  await sleep(200);
  const from = Date.now();
  const shot = await evaluate(s, `window.conn.browser.peek(${JSON.stringify(tab)}).then((p) => p === null ? 'none' : 'picture')`, { awaitPromise: true });
  check('the-peek-gave-up-waiting', shot === 'none' && Date.now() - from > 1000, `${shot} after ${Date.now() - from}ms`);
  await sleep(4500);
  await key(s, 'Ctrl+Shift+B');
  await sleep(800);
  const at = await evaluate(s, "[...document.querySelectorAll('[role=separator]')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 300 && r.width < 20).map((r) => ({ x: r.x + r.width / 2, y: 450 })).at(-1)");
  await drag(s, at.x, at.y, at.x - 90, at.y);
  await sleep(1000);
  const [page, box] = [await width(), await column()];
  check('the-page-is-as-wide-as-its-column', Math.abs(page - box) <= 2, `page ${page}, column ${box}`);
} finally { await stop(s); server.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
