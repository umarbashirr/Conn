/* Sign-ins that go through the Conn server (src/main/mcp-signin.js): one
   browser approval connects a Google MCP server, the refresh token stays in
   the vault and the client secret on the server, and mcp-proxy.js keeps a
   running chat supplied with access tokens. The provider and the MCP server
   are fakes on loopback; the Conn server, the bridge and the proxy are real. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-signin-'));
Object.assign(process.env, { HOME: home, USERPROFILE: home });
const require = createRequire(import.meta.url);
const { MCP_GALLERY } = require('../src/shared/mcp-gallery.js');

const SECRET = 'client-secret-fixture';
const CLIENT = 'fixture.apps.googleusercontent.com';
const NAME = 'google-drive';
const closers = [];
let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

async function serve(handle) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    handle(req, res, body);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

// ---- The provider ----------------------------------------------------------
const google = { mode: 'ok', expiresIn: 3600, refreshes: 0, issued: [], refreshTokens: [], challenge: null, redirect: null };
const accepted = new Set();
const providerUrl = await serve(async (req, res, body) => {
  const form = new URLSearchParams(body);
  const say = (status, out) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  if (form.get('client_id') !== CLIENT || form.get('client_secret') !== SECRET) return say(401, { error: 'invalid_client' });
  if (form.get('grant_type') === 'authorization_code') {
    const challenge = createHash('sha256').update(form.get('code_verifier')).digest('base64url');
    if (form.get('code') !== 'code-fixture' || challenge !== google.challenge || form.get('redirect_uri') !== google.redirect) return say(400, { error: 'invalid_grant' });
  } else {
    google.refreshes++;
    // Long enough for every caller of the same moment to be waiting.
    await new Promise((r) => { setTimeout(r, 50); });
    if (google.mode === 'down') return say(503, { error: 'unavailable' });
    if (google.mode === 'revoked' || form.get('refresh_token') !== google.refreshTokens.at(-1)) return say(400, { error: 'invalid_grant' });
  }
  const access = `access-fixture-${google.issued.length + 1}`;
  google.issued.push(access);
  accepted.clear();
  accepted.add(access);
  const rotate = form.get('grant_type') === 'authorization_code' || google.mode === 'rotate';
  if (rotate) google.refreshTokens.push(`refresh-fixture-${google.refreshTokens.length + 1}`);
  return say(200, { access_token: access, expires_in: google.expiresIn, ...(rotate && { refresh_token: google.refreshTokens.at(-1) }) });
});

// ---- The MCP server --------------------------------------------------------
const mcp = { seen: [], elsewhere: [], redirect: false };
const mcpOrigin = await serve((req, res, body) => {
  if (req.url !== '/mcp') { mcp.elsewhere.push(req.headers.authorization); return res.writeHead(404).end(); }
  const bearer = String(req.headers.authorization).replace(/^Bearer /, '');
  const message = body ? JSON.parse(body) : null;
  mcp.seen.push({ method: message?.method, bearer });
  if (!accepted.has(bearer)) return res.writeHead(401, { 'www-authenticate': 'Bearer realm="fake"' }).end();
  if (mcp.redirect) return res.writeHead(307, { location: '/elsewhere' }).end();
  if (req.method !== 'POST') return res.writeHead(405).end();
  if (message.id === undefined) return res.writeHead(202).end();
  const result = message.method === 'initialize'
    ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
    : { tools: [{ name: `find_${message.params?.cursor || 'files'}`, inputSchema: { type: 'object' } }] };
  // As an event stream, the way Google's servers may answer.
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
});

// The gallery entry points at the fake, here and in the proxy's own process.
const target = `${mcpOrigin}/mcp`;
MCP_GALLERY.find((g) => g.id === NAME).url = target;
const patch = path.join(home, 'patch.cjs');
fs.writeFileSync(patch, `require(${JSON.stringify(require.resolve('../src/shared/mcp-gallery.js'))}).MCP_GALLERY.find((g) => g.id === ${JSON.stringify(NAME)}).url = ${JSON.stringify(target)};\n`);
// Whatever tries to open a browser from the proxy leaves a mark.
const bin = path.join(home, 'bin');
const browserMark = path.join(home, 'browser-opened');
fs.mkdirSync(bin);
for (const opener of ['xdg-open', 'open']) fs.writeFileSync(path.join(bin, opener), `#!/bin/sh\ntouch '${browserMark}'\n`, { mode: 0o755 });

const registry = require('../src/main/mcp-registry.js');
const { Bridge } = require('../src/main/bridge.js');
const { createVault } = require('../src/main/vault.js');
const { createConnServer } = require('../src/main/conn-server.js');
const { startServer } = require('../server/index.js');

const until = async (test, what, ms = 10_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = test();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
};

function startProxy(launch) {
  const child = spawn(launch.command, launch.args, {
    env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: home, USERPROFILE: home, NODE_OPTIONS: `--require ${patch}`, ...launch.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const answers = new Map();
  const proxy = { child, log: '', out: '' };
  child.stderr.on('data', (d) => { proxy.log += d; });
  child.stdout.on('data', (d) => {
    proxy.out += d;
    for (const line of proxy.out.split('\n').slice(0, -1)) {
      const message = JSON.parse(line);
      if (message.id !== undefined) answers.set(message.id, message);
    }
  });
  let id = 0;
  const post = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  proxy.notify = (method) => post({ method });
  proxy.ask = async (method, params) => {
    const mine = ++id;
    post({ id: mine, method, params });
    return until(() => answers.get(mine), `${method} from the proxy\n${proxy.log}`);
  };
  closers.push(() => child.kill());
  return proxy;
}

try {
  const server = await startServer({
    port: 0, host: '127.0.0.1', clients: { google: { clientId: CLIENT, clientSecret: SECRET } }, tokensPerMinute: 1000,
    providers: { google: { authorize: `${providerUrl}/auth`, token: `${providerUrl}/token` } },
  });
  closers.push(() => server.stop());

  // Everything the Conn server ever says to this computer.
  let heard = '';
  const connServer = createConnServer({
    settings: () => ({ url: `http://127.0.0.1:${server.port}` }),
    request: async (...args) => {
      const res = await fetch(...args);
      heard += await res.clone().text();
      return res;
    },
  });
  const vault = createVault(path.join(home, 'vault'), {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value).map((b) => b ^ 0x5a),
    decryptString: (value) => Buffer.from(value).map((b) => b ^ 0x5a).toString(),
  }, 'win32');
  const config = () => fs.readFileSync(registry.FILE, 'utf8');
  const row = () => registry.listed([]).find((s) => s.name === NAME);
  const launched = (env) => registry.launchList(process.execPath, env).find((s) => s.name === NAME);

  let asked = null;
  let browser = async (url) => {
    asked = new URL(url).searchParams;
    google.challenge = asked.get('code_challenge');
    google.redirect = asked.get('redirect_uri');
    const back = new URL(google.redirect);
    back.search = new URLSearchParams({ code: 'code-fixture', state: asked.get('state') });
    assert.equal((await fetch(back)).status, 200);
  };
  registry.useSignIns({ offers: connServer.offers, trade: connServer.trade, openExternal: (url) => browser(url) });
  registry.add(NAME, { type: 'http', url: target });

  {
    assert.match((await registry.authenticate(NAME)).error, /keyring/);
    assert.equal(asked, null, 'nobody is sent to the browser for a sign-in that cannot be kept');
    registry.useVault({
      seal: (name, value) => vault.save({ name: `MCP: ${name}`, secret: JSON.stringify(value) }, 'mcp').entry?.id || null,
      open: (id) => { try { return JSON.parse(vault.readSecret(id, 'mcp').secret || 'null'); } catch { return null; } },
      drop: (id) => vault.remove(id),
    });
    assert.equal(row().signedIn, false);
    assert.equal(launched({}), undefined, 'no chat starts it before the sign-in');
    pass('without a vault, or a sign-in, the server stays out of chats');
  }

  {
    const real = browser;
    browser = async () => { registry.stopSignIns(); };
    assert.match((await registry.authenticate(NAME)).error, /cancelled/);
    browser = real;
    assert.equal(row().signedIn, false);
    pass('quitting cancels a sign-in that is waiting on the browser');
  }

  // Expired from the start, for the next check.
  google.expiresIn = 0;
  {
    assert.deepEqual(await registry.authenticate(NAME), { ok: true });
    assert.equal(asked.get('client_id'), CLIENT);
    assert.equal(asked.get('access_type'), 'offline');
    assert.equal(asked.get('prompt'), 'consent');
    assert.equal(asked.get('scope'), 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file');
    assert.equal(row().signedIn, true);
    assert.doesNotMatch(config(), /fixture/, 'mcp.json holds no token');
    const [item] = vault.list().entries;
    assert.ok(config().includes(item.id), 'only the id of the vault item');
    assert.ok(!JSON.stringify(row()).includes(item.id), 'which the panel is not told');
    pass('one approval signs in and leaves no token in mcp.json');
  }

  const bridge = new Bridge({ cwd: home, mcpToken: registry.tokenForProxy });
  await bridge.start();
  closers.push(() => bridge.stop());
  const launch = launched(bridge.env());
  const tokenFromBridge = (query = '', headers = {}) => fetch(`${bridge.url}/mcp-token/${NAME}${query}`, {
    headers: { 'x-conn-token': bridge.token, 'x-conn-mcp-key': launch.env.CONN_MCP_KEY, ...headers },
  });
  {
    assert.doesNotMatch(JSON.stringify(launch), /fixture/);
    assert.equal((await tokenFromBridge('', { 'x-conn-token': 'wrong' })).status, 401);
    assert.equal((await tokenFromBridge('', { 'x-conn-mcp-key': 'f'.repeat(48) })).status, 403);
    assert.equal((await tokenFromBridge('', { 'x-conn-mcp-key': '' })).status, 403);
    assert.equal(google.refreshes, 0);
    pass('the launch line carries no token, and only its key gets one');
  }

  {
    google.expiresIn = 3600;
    const got = await Promise.all(Array.from({ length: 5 }, async () => (await tokenFromBridge()).json()));
    assert.equal(google.refreshes, 1);
    for (const { token, expires } of got) {
      assert.equal(token, google.issued.at(-1));
      assert.ok(expires > Date.now() + 3_500_000);
    }
    assert.equal((await (await tokenFromBridge()).json()).token, got[0].token);
    assert.equal(google.refreshes, 1, 'one that is still good is handed out again');
    pass('an expired token is refreshed once for everyone asking');
  }

  const proxy = startProxy(launch);
  {
    const hello = await proxy.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
    assert.equal(hello.result.serverInfo.name, 'fake');
    proxy.notify('notifications/initialized');
    assert.equal((await proxy.ask('tools/list')).result.tools[0].name, 'find_files');
    assert.equal(google.refreshes, 1);
    pass('the proxy answers initialize and tools/list with the token it was given');
  }

  {
    accepted.clear();
    const answer = await proxy.ask('tools/list', { cursor: 'after401' });
    assert.equal(answer.result.tools[0].name, 'find_after401', 'the request arrives whole the second time');
    assert.equal(google.refreshes, 2);
    pass('a token the server turns down is refreshed and the request sent again');
  }

  {
    const [relay] = proxy.log.match(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}/) || [];
    assert.ok(relay, 'mcp-remote names the address it talks to');
    const before = mcp.seen.length;
    for (const other of [new URL('/', relay), `${relay}/more`, `${relay}?a=1`]) assert.equal((await fetch(other)).status, 404);
    assert.equal(mcp.seen.length, before);
    mcp.redirect = true;
    assert.ok((await proxy.ask('tools/list')).error);
    mcp.redirect = false;
    assert.equal(mcp.seen.length, before + 1);
    assert.deepEqual(mcp.elsewhere, [], 'nobody else is sent the token');
    pass('the proxy forwards to the one address only');
  }

  {
    google.mode = 'down';
    const kept = vault.list().entries[0].id;
    const answer = await tokenFromBridge('?fresh=1');
    assert.equal(answer.status, 502);
    assert.equal(typeof (await answer.json()).error, 'string');
    assert.equal(row().signedIn, true);
    assert.equal(vault.list().entries[0].id, kept);
    google.mode = 'rotate';
    assert.equal((await tokenFromBridge('?fresh=1')).status, 200);
    google.mode = 'ok';
    assert.equal((await tokenFromBridge('?fresh=1')).status, 200, 'the new refresh token is the one used from here');
    assert.equal(vault.list().entries.length, 1);
    assert.doesNotMatch(config(), /fixture/);
    pass('an outage keeps the sign-in, and a new refresh token replaces the old');
  }

  {
    google.mode = 'revoked';
    accepted.clear();
    const before = mcp.seen.length;
    assert.ok((await proxy.ask('tools/list')).error);
    assert.equal(mcp.seen.length, before + 1);
    assert.equal(row().signedIn, false);
    assert.equal(launched(bridge.env()), undefined);
    assert.equal(vault.list().entries.length, 0);
    google.mode = 'ok';
    assert.deepEqual(await registry.authenticate(NAME), { ok: true });
    assert.equal((await proxy.ask('tools/list')).result.tools[0].name, 'find_files', 'the running chat picks the new sign-in up');
    pass('a sign-in the provider ended shows as signed out until the next one');
  }

  {
    // Turns down every token, however new.
    const add = accepted.add;
    accepted.clear();
    accepted.add = () => accepted;
    const before = mcp.seen.length;
    assert.ok((await proxy.ask('tools/list')).error);
    accepted.add = add;
    assert.equal(mcp.seen.length, before + 2, 'one retry and no more');
    assert.ok(!fs.existsSync(browserMark), 'mcp-remote opens no browser');
    assert.equal(proxy.child.exitCode, null);
    pass('a server that keeps saying no gets one retry and no second sign-in');
  }

  {
    registry.add(NAME, { type: 'http', url: target });
    assert.equal(vault.list().entries.length, 0, 'replacing a server drops its sign-in');
    assert.equal(row().signedIn, false);
    assert.deepEqual(await registry.authenticate(NAME), { ok: true });
    assert.equal(vault.list().entries.length, 1);
    registry.remove(NAME);
    assert.equal(vault.list().entries.length, 0);
    assert.equal((await tokenFromBridge()).status, 403);
    pass('removing or replacing a server deletes its vault item');
  }

  {
    registry.add('by-hand', { type: 'http', url: target, headers: { Authorization: 'Bearer own-token' } });
    const launch = registry.launchList(process.execPath, bridge.env()).find((s) => s.name === 'by-hand');
    assert.ok(launch, 'it is not asked to sign in');
    assert.equal(registry.headersForProxy('by-hand', launch.env.CONN_MCP_KEY).CONN_MCP_HEADER_AUTHORIZATION, 'Bearer own-token');
    assert.equal(await registry.tokenForProxy('by-hand', launch.env.CONN_MCP_KEY), null);
    registry.remove('by-hand');
    pass('a server added by hand with its own token keeps using it');
  }

  {
    assert.ok(google.issued.length && heard.includes(google.issued[0]), 'what the server said was recorded');
    assert.ok(!heard.includes(SECRET));
    for (const entry of fs.readdirSync(home, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const text = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
      assert.doesNotMatch(text, /client-secret-fixture|access-fixture|refresh-fixture/, entry.name);
    }
    assert.doesNotMatch(proxy.log + proxy.out, /client-secret-fixture|access-fixture|refresh-fixture/);
    pass('the client secret never reaches this computer, and no token reaches a file or a log');
  }
} finally {
  for (const close of closers.reverse()) await close();
  fs.rmSync(home, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
