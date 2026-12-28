'use strict';
// mcp-remote's proxy for one of Conn's servers, named by the one argument.
// The header values come from ~/.conn/mcp.json by way of the environment, so
// no token is ever on a command line. See launchList in mcp-registry.js. A
// server whose token is in Conn's vault has none there: the proxy asks the
// running Conn for it over the bridge, with the key it was launched with.
const { randomBytes } = require('crypto');
const http = require('http');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { pathToFileURL } = require('url');
const { proxyLaunch } = require('./mcp-registry');
const { EARLY } = require('./mcp-signin');
const { trustSystem } = require('./system-ca');

// These describe one connection, not the message, or are filled in again by
// fetch. It also unpacks the body, so the encoding and length no longer hold.
const OWN_REQUEST = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'accept-encoding', 'expect', 'upgrade', 'authorization']);
const OWN_ANSWER = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding', 'www-authenticate']);

const without = (headers, names) => Object.fromEntries(Object.entries(headers).filter(([k]) => !names.has(k)));

/* A server Conn signed in to needs a new access token every hour or so, and
   mcp-remote has no way to take one while it runs: it brings its own fetch.
   So it talks to this address instead, and each request goes on to the real
   server with the token of the moment. The path is random because any program
   on this computer can reach the port. Resolves the address to use.

   ask(fresh) resolves { token, expires } or throws with words to show. */
async function startTokenRelay(target, ask) {
  let held = null;
  let asking = null;

  // rejected is a token the server just turned down. Another request may have
  // replaced it already.
  async function tokenNow(rejected) {
    if (held && held.token !== rejected && held.expires - EARLY > Date.now()) return held.token;
    asking ??= ask(!!rejected).finally(() => { asking = null; });
    held = await asking;
    return held.token;
  }

  async function forward(req, res) {
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    // Read whole, since a body that was streamed away cannot be sent again.
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = parts.length ? Buffer.concat(parts) : undefined;
    const headers = without(req.headers, OWN_REQUEST);
    // A redirect is an error: the token is for this one address.
    const send = (token) => fetch(target, {
      method: req.method, headers: { ...headers, authorization: `Bearer ${token}` }, body, redirect: 'error', signal: gone.signal,
    });
    const token = await tokenNow();
    let answer = await send(token);
    if (answer.status === 401) {
      await answer.body?.cancel();
      answer = await send(await tokenNow(token));
    }
    // To mcp-remote a 401 means sign in, and that is Conn's to do.
    res.writeHead(answer.status === 401 ? 403 : answer.status, without(Object.fromEntries(answer.headers), OWN_ANSWER));
    // An event stream can be quiet for long, and its reader waits on these.
    res.flushHeaders();
    if (answer.body) await pipeline(Readable.fromWeb(answer.body), res);
    else res.end();
  }

  const route = `/${randomBytes(24).toString('hex')}`;
  const server = http.createServer((req, res) => {
    if (req.url !== route) {
      res.writeHead(404).end();
      return;
    }
    forward(req, res).catch((err) => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(err.words || 'Could not reach the server.');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  // mcp-remote decides when this process is done.
  server.unref();
  return `http://127.0.0.1:${server.address().port}${route}`;
}

async function main() {
  trustSystem();
  const name = process.argv[2];
  const { entry, args, env, vaultHeaders, via } = proxyLaunch(name);
  Object.assign(process.env, env);
  const { CONN_BRIDGE_URL: url, CONN_TOKEN: token, CONN_MCP_KEY: key } = process.env;
  const fromConn = (route, wait) => fetch(`${url}/${route}`, {
    headers: { 'x-conn-token': token, 'x-conn-mcp-key': key },
    signal: AbortSignal.timeout(wait),
  });
  if (url && token && key && vaultHeaders) {
    const res = await fromConn(`mcp-headers/${encodeURIComponent(name)}`, 10000);
    if (!res.ok) throw new Error(`Conn would not give ${name} its token (${res.status}). Is Conn running?`);
    Object.assign(process.env, (await res.json()).env);
  }
  if (via) {
    args[0] = await startTokenRelay(args[0], async (fresh) => {
      // Longer than Conn itself waits on its server, so its reason gets here.
      const res = await fromConn(`mcp-token/${encodeURIComponent(name)}${fresh ? '?fresh=1' : ''}`, 25000).catch(() => null);
      const got = await res?.json().catch(() => null);
      if (res?.ok && got?.token) return got;
      const words = (res?.status === 502 && got?.error) || `Conn would not give ${name} its token. Is Conn running?`;
      throw Object.assign(new Error(words), { words });
    });
  }
  for (const k of ['CONN_MCP_KEY', 'CONN_TOKEN']) delete process.env[k];
  process.argv = [process.argv[0], entry, ...args];
  await import(pathToFileURL(entry).href);
}

main().catch((err) => {
  process.stderr.write(`${err?.message || err}\n`);
  process.exit(1);
});
