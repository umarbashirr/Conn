'use strict';
// The MCP servers Conn starts every agent session with, whichever CLI runs
// it. Configured once here rather than once per CLI, in the same shape as a
// .mcp.json so an existing config can be pasted in.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { DIR } = require('./projects');
const shellEnv = require('./shell-env');
const { createSignIns } = require('./mcp-signin');
const { MCP_GALLERY } = require('../shared/mcp-gallery');

const FILE = path.join(DIR, 'mcp.json');
// mcp-remote keeps its OAuth tokens here, keyed by a hash of the server URL.
// Every agent process gets the same directory, so one sign-in covers all of them.
const AUTH_DIR = path.join(DIR, 'mcp-auth');
// Kept inside the asar when packaged, like mcp/server.js: the node that runs it
// is electron-as-node, which can read the archive and resolve the packed deps.
const REMOTE = path.join(__dirname, '..', '..', 'node_modules', 'mcp-remote', 'dist');
// Electron's node gives each address 250ms to connect before trying the next,
// shorter than the round trip to some of these hosts from far away, and then
// fails every one of them. Newer node waits 500ms.
const NODE_FLAGS = ['--network-family-autoselection-attempt-timeout=500'];

// Conn's own servers go by these names in every session.
const RESERVED = new Set(['preview', 'conn']);
const NAME = /^[A-Za-z0-9_-]+$/;

function read() {
  try {
    const servers = JSON.parse(fs.readFileSync(FILE, 'utf8'))?.mcpServers;
    return servers && typeof servers === 'object' && !Array.isArray(servers) ? servers : {};
  } catch {
    return {};
  }
}

function write(servers) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = `${FILE}.${process.pid}`;
  // Only this user can read it, since a server's headers can hold a token. The
  // rename carries the mode over a file an older version left readable.
  fs.writeFileSync(tmp, JSON.stringify({ mcpServers: servers }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/* Header values a server was added with (a pasted token, mostly) go into
   Conn's vault rather than this file once the vault is open: the config
   keeps `vaultHeaders`, the item's id, and `headerKeys`, their names. Main
   reads them when it needs them. mcp-proxy.js runs in a process of its own,
   where the vault cannot be opened, so it asks main over the bridge with a
   key made for this run of Conn (see headersForProxy). */
let sealer = null;
const proxyKeys = new Map();

// A value written as ${VAR} names one of the user's variables, not a secret.
const literalHeaders = (headers) => Object.fromEntries(Object.entries(headers || {}).filter(([, v]) => !/\$\{[^}]+}/.test(String(v))));

function sealed(name, config) {
  if (!sealer || config.tokenFrom || !config.headers) return config;
  const secret = literalHeaders(config.headers);
  if (!Object.keys(secret).length) return config;
  const id = sealer.seal(name, secret);
  if (!id) return config;
  const rest = Object.fromEntries(Object.entries(config.headers).filter(([k]) => !(k in secret)));
  return {
    ...config,
    headers: Object.keys(rest).length ? rest : undefined,
    vaultHeaders: id,
    headerKeys: [...new Set([...(config.headerKeys || []), ...Object.keys(secret)])],
  };
}

// Called once the vault is open. Moves any token still in mcp.json into it.
function useVault(api) {
  sealer = api;
  const servers = read();
  let moved = false;
  for (const [name, config] of Object.entries(servers)) {
    const next = sealed(name, config);
    if (next !== config) { servers[name] = next; moved = true; }
  }
  if (moved) write(servers);
}

/* A marketplace server whose sign-in Conn runs itself (mcp-signin.js), because
   its provider only takes a registered client. The config keeps `vaultGrant`,
   the id of the vault item with the refresh token. One with a header of its own,
   or a CLI's token, keeps using that. */
const viaEntry = (config) => (config?.headers || config?.vaultHeaders || config?.tokenFrom ? null
  : MCP_GALLERY.find((g) => g.via && g.url === config?.url) || null);

const grants = createSignIns({
  sealer: () => sealer,
  moved(id, next) {
    const servers = read();
    const name = Object.keys(servers).find((n) => servers[n].vaultGrant === id);
    if (!name) return false;
    if (next !== id) write({ ...servers, [name]: { ...servers[name], vaultGrant: next || undefined } });
    return true;
  },
});

// { offers, trade } of conn-server.js, and how to open a page in the browser.
function useSignIns(api) {
  grants.use(api);
}

const typeOf = (config) => config.command ? 'stdio' : config.type === 'sse' ? 'sse' : 'http';

function add(name, config) {
  const clean = String(name || '').trim();
  if (!NAME.test(clean)) throw new Error('a server name is letters, digits, dash or underscore');
  if (RESERVED.has(clean)) throw new Error(`${clean} is the name of one of Conn's own servers`);
  if (!config || typeof config !== 'object' || !(config.command || config.url)) {
    throw new Error('a server needs a command to run or a url to reach');
  }
  const servers = read();
  const was = servers[clean];
  // A grant only ever comes from signing in, never from a config handed over.
  const next = sealed(clean, { ...config, vaultGrant: undefined });
  signIns.get(clean)?.cancel?.();
  if (was?.vaultGrant) grants.drop(was.vaultGrant);
  if (was?.vaultHeaders && was.vaultHeaders !== next.vaultHeaders) sealer?.drop(was.vaultHeaders);
  write({ ...servers, [clean]: next });
  return clean;
}

function remove(name) {
  const servers = read();
  if (servers[name]?.vaultHeaders) sealer?.drop(servers[name].vaultHeaders);
  if (servers[name]?.vaultGrant) grants.drop(servers[name].vaultGrant);
  signIns.get(name)?.cancel?.();
  delete servers[name];
  write(servers);
}

// A header reaches mcp-remote as a ${VAR} it fills in from its environment,
// since a value on the command line is there for any process list to read.
const headerVar = (key) => `CONN_MCP_HEADER_${key.toUpperCase().replace(/-/g, '_')}`;
const headerArg = (key) => `${key}:\${${headerVar(key)}}`;

// The token a CLI you are signed in to hands out, or null when it is missing or
// signed out. gh is the only one so far. The answer is kept for half a minute:
// the listing and every chat start ask, and each ask blocks this process while
// gh reads its keyring.
const CLI_TOKEN_TTL = 30 * 1000;
const cliTokens = new Map();

function cliToken(cli) {
  if (!cli) return null;
  const kept = cliTokens.get(cli);
  if (kept && Date.now() - kept.at < CLI_TOKEN_TTL) return kept.token;
  let token = null;
  try {
    const out = execFileSync(cli, ['auth', 'token'], {
      env: shellEnv.env(), encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    });
    token = out.trim() || null;
  } catch {}
  cliTokens.set(cli, { at: Date.now(), token });
  return token;
}

// A server added with tokenFrom stores no token. It sends the CLI's current
// one, so signing in to the CLI again carries over.
function headersOf(config) {
  const own = { ...config.headers, ...(config.vaultHeaders && sealer?.open(config.vaultHeaders)) };
  if (!config.tokenFrom) return own;
  return { ...own, Authorization: `Bearer ${cliToken(config.tokenFrom) || ''}` };
}

const headerNames = (config) => [...new Set([...Object.keys(config.headers || {}), ...(config.headerKeys || []), ...(config.tokenFrom ? ['Authorization'] : [])])];

// What the bridge answers a proxy that asks for its server's headers, given
// the key launchList put in its environment. Null for anything else.
function headersForProxy(name, key) {
  const config = read()[name];
  return config?.vaultHeaders && keyFits(name, key) ? headerEnv(config) : null;
}

// The access token for a server Conn signed in to: { token, expires }, or
// { error } when there is none to be had. Null for a wrong key.
async function tokenForProxy(name, key, fresh) {
  const config = read()[name];
  const entry = viaEntry(config);
  if (!entry || !keyFits(name, key)) return null;
  if (!config.vaultGrant) return { error: `${entry.name} is signed out. Sign in from Marketplace.` };
  return grants.token(config.vaultGrant, name, entry.via, fresh);
}

function keyFits(name, key) {
  const want = proxyKeys.get(name);
  if (!want || typeof key !== 'string') return false;
  const [a, b] = [Buffer.from(key), Buffer.from(want)];
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function proxyKey(name) {
  if (!proxyKeys.has(name)) proxyKeys.set(name, crypto.randomBytes(24).toString('hex'));
  return proxyKeys.get(name);
}

function headerEnv(config) {
  // A ${VAR} of the user's own is expanded here, where mcp-remote used to do it.
  return Object.fromEntries(Object.entries(headersOf(config)).map(([k, v]) => [
    headerVar(k),
    String(v).replace(/\$\{([^}]+)}/g, (whole, name) => process.env[name] ?? whole),
  ]));
}

// The arguments both mcp-remote entry points take, so the proxy and the sign-in
// hash the server the same way and find the same token.
function remoteArgs(config) {
  const args = [config.url];
  for (const k of headerNames(config)) args.push('--header', headerArg(k));
  if (typeOf(config) === 'sse') args.push('--transport', 'sse-only');
  return args;
}

// What mcp-proxy.js runs mcp-remote's proxy with for one server.
function proxyLaunch(name) {
  const config = read()[name];
  if (!config?.url) throw new Error(`${name} is not one of Conn's remote servers`);
  const via = !!viaEntry(config);
  return {
    entry: path.join(REMOTE, 'proxy.js'),
    // Conn has done the sign-in, so mcp-remote must not start one of its own.
    args: via ? [...remoteArgs(config), '--no-oauth', '--transport', 'http-only'] : remoteArgs(config),
    env: headerEnv(config),
    vaultHeaders: !!config.vaultHeaders,
    via,
  };
}

// Every server as a stdio process, the one shape every CLI accepts at session
// start. A remote server runs behind mcp-remote, which is what lets them share
// one token cache instead of each CLI signing in on its own. Its launch line
// names the server and nothing more, since any account can read one.
//
// A server that signs in with OAuth is left out until it has a token. Without
// one its proxy opens the browser the moment a chat starts, and codex gives a
// server ten seconds to come up, far too short to finish a sign-in. The
// Authenticate button is where that happens instead. One whose token comes from
// a CLI is left out while that CLI is signed out, for the same reason.
function launchList(node, bridgeEnv = {}) {
  return Object.entries(read()).filter(([name]) => !awaitingSignIn(name)).map(([name, config]) => (typeOf(config) === 'stdio'
    ? { name, command: config.command, args: config.args || [], env: config.env || {} }
    : {
      name,
      command: node,
      args: [...NODE_FLAGS, path.join(__dirname, 'mcp-proxy.js'), name],
      env: {
        MCP_REMOTE_CONFIG_DIR: AUTH_DIR,
        ...(config.tokenFrom ? cliEnv() : {}),
        ...(config.vaultHeaders || viaEntry(config) ? { ...bridgeEnv, CONN_MCP_KEY: proxyKey(name) } : {}),
      },
    }));
}

// What gh needs to find its sign-in, which may be in the system keyring. codex
// starts a server with little more than PATH and HOME.
const CLI_ENV = ['GH_CONFIG_DIR', 'GH_HOST', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
const cliEnv = () => Object.fromEntries(CLI_ENV.filter((k) => shellEnv.env()[k]).map((k) => [k, shellEnv.env()[k]]));

// mcp-remote's own getServerUrlHash and getConfigDir, for the arguments
// remoteArgs passes: the url, then the headers as mcp-remote parses them back
// out of each --header, keys sorted. It hashes before it fills in the ${VAR}s,
// so a header's value never changes which token file a server uses.
function tokensFile(config) {
  const headers = {};
  for (const k of headerNames(config)) {
    const match = headerArg(k).match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (match) headers[match[1]] = match[2];
  }
  const parts = [config.url];
  if (Object.keys(headers).length) parts.push(JSON.stringify(headers, Object.keys(headers).sort()));
  const hash = crypto.createHash('md5').update(parts.join('|')).digest('hex');
  return path.join(AUTH_DIR, 'mcp-remote-v1', `${hash}_tokens.json`);
}

// Only the marketplace's servers are known to sign in with OAuth. One added by
// hand could go either way, so it is started as before.
const OAUTH_URLS = new Set(MCP_GALLERY.filter((g) => g.auth === 'oauth' && !g.via).map((g) => g.url));

function awaitingSignIn(name) {
  const config = read()[name];
  return !!config && (OAUTH_URLS.has(config.url) || !!viaEntry(config) || !!config.tokenFrom) && !signedIn(name);
}

function signedIn(name) {
  const config = read()[name];
  if (config?.tokenFrom) return !!cliToken(config.tokenFrom);
  if (viaEntry(config)) return !!config.vaultGrant;
  return !!config && typeOf(config) !== 'stdio' && fs.existsSync(tokensFile(config));
}

// One initialize, the request a proxy starts with, so a token the server turns
// down is never saved.
async function checkToken(entry, token) {
  let res;
  try {
    res = await fetch(entry.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'conn', version: '1' } },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    return `could not reach ${entry.name}: ${e.message}`;
  }
  res.body?.cancel();
  if (res.status === 401 || res.status === 403) return `${entry.name} did not accept that token`;
  return res.ok ? null : `${entry.name} answered ${res.status}`;
}

// Whether a token server can be added with the CLI's sign-in rather than a
// pasted token.
async function cliSignedIn(id) {
  const entry = MCP_GALLERY.find((g) => g.id === id && g.auth === 'token');
  await shellEnv.ready();
  return !!entry && !!cliToken(entry.token.cli);
}

// Adds a gallery server that takes a token. A pasted one is stored as its
// header; without one the server is added to use the CLI's, and stores none.
async function addWithToken(id, pasted) {
  const entry = MCP_GALLERY.find((g) => g.id === id && g.auth === 'token');
  if (!entry) return { error: `${id} is not a server that takes a token` };
  await shellEnv.ready();
  const token = pasted?.trim() || cliToken(entry.token.cli);
  if (!token && !entry.token.cli) return { error: `Paste a ${entry.name} token.` };
  if (!token) return { error: `${entry.name} CLI is signed out. Run ${entry.token.login}, or paste a token.` };
  const refused = await checkToken(entry, token);
  if (refused) return { error: refused };
  add(id, pasted?.trim()
    ? { type: 'http', url: entry.url, headers: { Authorization: `Bearer ${token}` } }
    : { type: 'http', url: entry.url, tokenFrom: entry.token.cli });
  return { ok: true };
}

const AUTH_TIMEOUT = 5 * 60 * 1000;
const signIns = new Map();

// Runs mcp-remote's client once. It opens the browser for OAuth itself when the
// server asks for it, saves the token where every agent's proxy looks, lists
// the tools and exits 0. A server without auth goes straight to the listing.
// Electron runs it as node directly, since the node shim is a .cmd on Windows
// and that cannot be spawned without a shell.
function authenticate(name) {
  if (signIns.has(name)) return signIns.get(name).done;
  const config = read()[name];
  if (!config) return Promise.resolve({ error: `${name} is not one of Conn's servers` });
  if (typeOf(config) === 'stdio') {
    return Promise.resolve({ error: `${name} runs as a local process, so there is nothing to sign in to` });
  }
  const entry = viaEntry(config);
  if (entry) return signInHere(name, entry);
  // stdin stays open: the client shuts down as soon as it closes.
  const child = spawn(process.execPath, [...NODE_FLAGS, path.join(REMOTE, 'client.js'), ...remoteArgs(config)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_USE_SYSTEM_CA: '1', MCP_REMOTE_CONFIG_DIR: AUTH_DIR, ...headerEnv(config) },
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });
  // Every line mcp-remote logs starts with its pid in brackets; the lines in
  // between are stack traces.
  let last = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    for (const line of chunk.split('\n')) {
      const said = line.replace(/^(\[\d+\] )+/, '').trim();
      if (said !== line.trim() && said) last = said;
    }
  });
  const timer = setTimeout(() => {
    last = 'the sign-in was not finished within 5 minutes';
    child.kill();
  }, AUTH_TIMEOUT);
  const done = new Promise((resolve) => {
    child.on('error', (e) => { last = e.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      signIns.delete(name);
      resolve(code === 0 ? { ok: true } : { error: last || `mcp-remote exited with code ${code}` });
    });
  });
  signIns.set(name, { stop: () => child.kill(), done });
  return done;
}

// The sign-in of a server Conn signs in to itself.
function signInHere(name, entry) {
  const stopped = new AbortController();
  const run = async () => {
    const { grant, error } = await grants.signIn(name, entry, AbortSignal.any([stopped.signal, AbortSignal.timeout(AUTH_TIMEOUT)]));
    if (error) return { error };
    const servers = read();
    if (servers[name]?.url !== entry.url) {
      grants.drop(grant);
      return { error: `The ${entry.name} connection changed. Try again.` };
    }
    const was = servers[name].vaultGrant;
    write({ ...servers, [name]: { ...servers[name], vaultGrant: grant } });
    if (was) grants.drop(was);
    return { ok: true };
  };
  const attempt = { stop: () => stopped.abort() };
  // Removing or replacing the server ends its sign-in, and the next one must
  // not be handed this attempt.
  attempt.cancel = () => { attempt.stop(); signIns.delete(name); };
  attempt.done = run().catch((err) => ({ error: err.message })).finally(() => {
    if (signIns.get(name) === attempt) signIns.delete(name);
  });
  signIns.set(name, attempt);
  return attempt.done;
}

function stopSignIns() {
  for (const { stop } of signIns.values()) stop();
}

// The servers as catalog rows. A CLI's own server of the same name gives way,
// so the panel shows the entry Conn hands every session.
function listed(rows) {
  const ours = Object.entries(read()).map(([name, config]) => ({
    name,
    runtime: name,
    scope: 'conn',
    type: typeOf(config),
    target: config.command ? [config.command, ...(config.args || [])].join(' ') : config.url,
    // Headers can hold a token, and the panel has no use for them.
    config: { ...config, headers: undefined, vaultHeaders: undefined, vaultGrant: undefined },
    enabled: true,
    editable: false,
    removable: true,
    status: 'configured',
    error: null,
    tools: null,
    signedIn: signedIn(name),
    via: !!viaEntry(config),
  }));
  const names = new Set(ours.map((s) => s.name));
  return [...rows.filter((s) => !names.has(s.name)), ...ours].sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  FILE, read, add, remove, launchList, proxyLaunch, cliSignedIn, addWithToken, authenticate, stopSignIns, listed,
  useVault, headersForProxy, useSignIns, tokenForProxy,
};
