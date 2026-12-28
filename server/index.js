'use strict';

const http = require('http');
const { WebSocketServer } = require('ws');
const { createRelay } = require('./relay');
const { createConnect, fromEnv } = require('./connect');
const { perMinute } = require('./limits');
const { MAX_FRAME, MAX_BODY, SOCKETS_PER_ADDRESS, SOCKET, TOKEN, HOOK, MAX_HOOK, hookAnswer, NO_KEY, keyOf, placeOf, same } = require('./wire');

// Matched as written: nothing here needs a path resolved or decoded.
const pathOf = (req) => String(req.url).split('?')[0];

const readJson = async (req) => JSON.parse((await readBody(req, MAX_BODY)).toString('utf8'));

function readBody(req, most) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size > most) {
        // Told why before the line is cut.
        reject(new Error('too long'));
        req.pause();
        return;
      }
      parts.push(part);
    });
    req.on('error', reject);
    req.on('end', () => resolve(Buffer.concat(parts)));
  });
}

function startServer({
  port = 8787, host = '0.0.0.0', key = '', trustProxy = false,
  clients = {}, providers, maxRooms, dialsPerMinute = 120, tokensPerMinute = 30, hooksPerMinute = 120, socketsPerAddress = SOCKETS_PER_ADDRESS,
} = {}) {
  const relay = createRelay({ key, maxRooms });
  const connect = createConnect({ clients, providers });
  const dials = perMinute(dialsPerMinute);
  const tokens = perMinute(tokensPerMinute);
  const hooks = perMinute(hooksPerMinute);
  const open = new Map();

  // Behind a proxy the last address in the list is the one the proxy itself
  // saw. Any before it are whatever the caller wrote.
  function addressOf(req) {
    const said = trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    return placeOf(said || req.socket.remoteAddress || '');
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        ...(!req.complete && { connection: 'close' }),
      }).end(JSON.stringify(body));
    };
    const pathname = pathOf(req);
    if (req.method === 'GET' && pathname === '/health') return send(200, { ok: true });
    const hook = req.method === 'POST' && pathname.match(HOOK);
    if (hook) {
      if (!hooks.take(addressOf(req))) return send(429, { error: 'slow_down' });
      let sent;
      try { sent = await readBody(req, MAX_HOOK); } catch { return send(413, { error: 'too_long' }); }
      return send(...hookAnswer(await relay.hook(hook[1], hook[2], (name) => req.headers[name], sent)));
    }
    const token = req.method === 'POST' && pathname.match(TOKEN);
    if (!token && !(req.method === 'GET' && pathname === '/v1/connect')) return send(404, { error: 'not_found' });
    if (!tokens.take(addressOf(req))) return send(429, { error: 'slow_down' });
    if (key && !same(req.headers['x-conn-key'], key)) return send(401, { error: 'key' });
    if (!token) return send(200, { providers: connect.offers() });
    let body;
    try { body = await readJson(req); } catch { return send(400, { error: 'invalid_request' }); }
    const answer = await connect.token(token[1], body);
    return send(answer.status, answer.body);
  });
  server.requestTimeout = 30_000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const refuse = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`);
    const [, end, room] = pathOf(req).match(SOCKET) || [];
    if (!end) return refuse('404 Not Found');
    // The computer is not a web page, and a browser always names the page's origin.
    if (/^https?:/i.test(req.headers.origin || '') && end !== 'phone') return refuse('403 Forbidden');
    const who = addressOf(req);
    if (!dials.take(who) || (open.get(who) || 0) >= socketsPerAddress) return refuse('429 Too Many Requests');
    open.set(who, (open.get(who) || 0) + 1);
    socket.on('close', () => {
      const left = open.get(who) - 1;
      if (left > 0) open.set(who, left);
      else open.delete(who);
    });
    return wss.handleUpgrade(req, socket, head, (ws) => relay[end](ws, room));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({
      port: server.address().port,
      stop() {
        dials.stop();
        tokens.stop();
        hooks.stop();
        relay.stop();
        wss.close();
        server.closeAllConnections();
        return new Promise((done) => { server.close(done); });
      },
    }));
  });
}

if (require.main === module) {
  const { env } = process;
  const clients = fromEnv(env);
  const key = keyOf(env);
  startServer({
    port: Number(env.PORT) || 8787,
    host: env.HOST || '0.0.0.0',
    key,
    trustProxy: env.TRUST_PROXY === '1',
    clients,
  }).then((running) => {
    console.log(`Conn server on port ${running.port}. Sign-ins: ${Object.keys(clients).join(', ') || 'none'}.${key ? ' A key is needed.' : ''}`);
    if (!key) console.warn(NO_KEY);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => running.stop().then(() => process.exit(0)));
  }, (err) => {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { startServer };
