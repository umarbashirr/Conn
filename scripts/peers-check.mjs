/* peers.sessions() against real HTTP servers: a window that answers, one that
   hangs past the timeout, and one without the route. Only all-answered gives
   a list; any silent window gives null, so no session is resumed.
   Run: node scripts/peers-check.mjs */
import http from 'node:http';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPeers } = require('../src/main/peers.js');

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` got ${JSON.stringify(got)}`}`); if (!ok) failed++; };

const serve = (handler) => new Promise((done) => {
  const srv = http.createServer(handler).listen(0, '127.0.0.1', () => done({ srv, url: `http://127.0.0.1:${srv.address().port}` }));
});
const answers = await serve((req, res) => {
  if (req.headers['x-conn-token'] !== 'tok') { res.writeHead(401); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ sessions: ['abc-1', 'abc-2', 'bad id!', 7] }));
});
const hangs = await serve(() => {});
const old = await serve((req, res) => { res.writeHead(404); res.end(); });

const win = (s, pid) => ({ url: s.url, token: 'tok', pid });
const peersOf = (list) => createPeers({ windows: () => list, pid: 1 });

check('no-other-window-is-an-empty-list', JSON.stringify(await peersOf([win(answers, 1)]).sessions()) === '[]', await peersOf([win(answers, 1)]).sessions());
const one = await peersOf([win(answers, 2)]).sessions();
check('an-answering-window-lists-its-clean-sessions', JSON.stringify(one) === '["abc-1","abc-2"]', one);
const t0 = Date.now();
const silent = await peersOf([win(answers, 2), win(hangs, 3)]).sessions();
check('a-silent-window-makes-it-unknown', silent === null, silent);
check('and-it-is-told-within-the-timeout', Date.now() - t0 < 2500, Date.now() - t0);
const noRoute = await peersOf([win(old, 4)]).sessions();
check('a-window-without-the-route-is-unknown', noRoute === null, noRoute);
const gone = await peersOf([{ url: 'http://127.0.0.1:1', token: 'tok', pid: 5 }]).sessions();
check('a-refused-connection-is-unknown', gone === null, gone);

for (const s of [answers, hangs, old]) s.srv.closeAllConnections?.(), s.srv.close();
console.log(failed ? `${failed} failed` : 'all peers checks passed');
process.exit(failed ? 1 : 0);
