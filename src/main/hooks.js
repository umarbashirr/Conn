'use strict';
/* The two ways an event reaches a webhook watcher (watchers.js `receive`,
   docs/plans/teammates/specs/14-watchers.md section 7).

   From this computer: a listener on 127.0.0.1, on a port kept from one start
   to the next. From anywhere, for the watchers that ask for it: the Conn
   server, over a control socket that goes out from here (phone-relay.js), in
   a room of its own. Both are open only while a watcher needs them, and only
   in the process that checks the watchers. */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { startPhoneRelay } = require('./phone-relay');

const MAX_BODY = 256_000;
const PATH = /^\/hook\/([0-9a-f]{32})$/;
const ANSWERS = { 200: 'duplicate', 202: 'accepted', 401: 'signature', 404: 'not_found', 413: 'too_long', 429: 'slow_down', 503: 'away' };
const roomOf = (secret) => crypto.createHash('sha256').update(secret).digest('hex');
const somePort = () => 20_000 + crypto.randomInt(10_000);

function createHooks({ file, receive, sources, server, owns = () => true, onChange = () => {} }) {
  let kept = null;
  let listener = null;
  let listening = false;
  let trouble = '';
  let relay = null;
  let relayTo = '';

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  // The port and the room's secret. Another window may have made them.
  function own() {
    try {
      const { port, secret } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Number.isInteger(port) && /^[0-9a-f]{64}$/.test(secret)) { kept = { port, secret }; return kept; }
    } catch { /* made below */ }
    if (!kept) kept = { port: somePort(), secret: crypto.randomBytes(32).toString('hex') };
    try { save(); } catch { /* kept in memory until it can be */ }
    return kept;
  }

  function listen() {
    if (listener) return;
    const { port } = own();
    const srv = http.createServer((req, res) => {
      const send = (status) => {
        if (res.destroyed) return;
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(!req.complete && { connection: 'close' }) })
          .end(JSON.stringify(status < 300 ? { ok: true, status: ANSWERS[status] } : { error: ANSWERS[status] }));
      };
      const [, token] = (req.method === 'POST' && PATH.exec(String(req.url).split('?')[0])) || [];
      if (!token) return send(404);
      const parts = [];
      let size = 0;
      req.on('data', (part) => {
        size += part.length;
        if (size > MAX_BODY) { req.pause(); req.removeAllListeners('end'); send(413); return; }
        parts.push(part);
      });
      req.on('error', () => {});
      req.on('end', () => send(receive({ token, headers: req.headers, body: Buffer.concat(parts) })));
      return undefined;
    });
    srv.requestTimeout = 30_000;
    listener = srv;
    srv.on('error', (e) => {
      if (listener !== srv) return;
      listener = null;
      listening = false;
      trouble = e.code === 'EADDRINUSE' ? `Another program on this computer is using port ${port}.` : `This computer would not listen on port ${port} (${e.code || e.message}).`;
      onChange();
    });
    srv.listen(port, '127.0.0.1', () => {
      if (listener !== srv) return;
      listening = true;
      trouble = '';
      onChange();
    });
  }

  function deaf() {
    const was = listener;
    listener = null;
    listening = false;
    trouble = '';
    was?.close();
    was?.closeAllConnections();
  }

  function hangUp() {
    relay?.stop();
    relay = null;
    relayTo = '';
  }

  /* Opens and closes what the watchers need now. Called when one changes and
     at every look of the timer, so a port that was taken is tried again and
     the process that takes the schedule over takes this over too. */
  function sync() {
    const on = owns() ? sources() : [];
    if (on.length) listen();
    else if (listener) deaf();
    const { origin, key } = on.some((s) => s.outside) ? server() : {};
    const to = origin ? `${origin}\0${key}` : '';
    if (to === relayTo) return;
    hangUp();
    if (!to) return;
    relayTo = to;
    relay = startPhoneRelay({ origin, key, secret: own().secret, onHook: receive, onState: onChange });
  }

  /* What a watcher's row shows: the address to give the other service, and
     whether an event sent to it now would arrive. '' while that is not known
     here, in a window that does not check the watchers. */
  function addressOf(source) {
    const { port, secret } = own();
    if (!source.outside) return { address: `http://127.0.0.1:${port}/hook/${source.token}`, open: listening, trouble };
    const { origin } = server();
    if (!origin) return { address: '', open: false, trouble: 'Set a Conn server in Settings, Phone, to get an address other services can reach.' };
    const state = relay?.state();
    return {
      address: `${origin}/v1/hook/${roomOf(secret)}/${source.token}`,
      open: state === 'ready',
      trouble: { down: 'The Conn server cannot be reached.', refused: 'The Conn server did not accept its key. Check it in Settings, Phone.' }[state] || '',
    };
  }

  return { sync, addressOf, stop() { deaf(); hangUp(); } };
}

module.exports = { createHooks, FILE_NAME: 'hooks.json' };
