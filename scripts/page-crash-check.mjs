/* A page whose process dies. On its way in it is loaded once more, so an agent
   asked to open a page gets the page; one that dies each time is an error; and
   a call to a page that is gone ends rather than waiting for ever. Run for a
   change to 'src/main/browser.js' (check.mjs). Starts a hidden Conn. */
import http from 'node:http';
import { boot, evaluate, invoke, stop } from '../.claude/skills/verify/drive.mjs';

let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };
const answer = (asked) => Promise.race([asked.then((v) => JSON.stringify(v), (e) => `error: ${e.message}`), new Promise((r) => setTimeout(() => r('no answer in 20s'), 20000).unref())]);

const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Shop</title><h1>Shop</h1>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const s = await boot();
try {
  // Every page made from now on dies `times` times, as soon as it is on anything.
  const dying = (times) => evaluate(s, `(() => { globalThis.dying = ${times}; if (globalThis.dyingPages) return; globalThis.dyingPages = true;
    electron.app.on('web-contents-created', (_e, wc) => wc.on('did-navigate', () => { if (/^(about:blank|http:)/.test(wc.getURL()) && globalThis.dying > 0) { globalThis.dying -= 1; wc.forcefullyCrashRenderer(); } })); })()`, { main: true });
  await dying(1);
  const first = await answer(invoke(s, 'navigate', { url }));
  check('a page that dies on its way in is loaded again', /"title":"Shop"/.test(first), first);
  const read = await answer(invoke(s, 'text'));
  check('and can be read', /Shop/.test(read), read);
  await dying(9);
  const never = await answer(invoke(s, 'navigate', { url }));
  check('one that dies each time is an error', /crashed/.test(never), never);
  for (const [tool, args] of [['snapshot', {}], ['evaluate', { code: '1 + 1' }]]) {
    const said = await answer(invoke(s, tool, args));
    check(`${tool} of a dead page ends`, /crashed/.test(said), said);
  }
  await dying(0);
  const after = await answer(invoke(s, 'navigate', { url }));
  check('it opens again after', /"title":"Shop"/.test(after), after);
} finally { await stop(s); server.close(); }
process.exit(failed ? 1 : 0);
