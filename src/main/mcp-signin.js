'use strict';

/* Sign-ins to MCP servers that only take a registered client, which mcp-remote
   cannot do. The browser step runs here; the Conn server adds the client's
   secret when a code or a refresh token is traded (server/connect.js), so the
   secret never reaches this computer.

   A grant is known by the id of its vault item, which holds the refresh token.
   Access tokens live only in this process's memory. */

const { authorizeInBrowser } = require('./oauth-loopback');

const TOKEN = /^[\x21-\x7e]{1,4096}$/;
// How long before a token expires to stop handing it out, so that one is not
// refused halfway through a request.
const EARLY = 60 * 1000;
const NO_VAULT = 'Unlock the system keyring and reopen Conn.';

const PROVIDERS = {
  // Without offline and consent Google gives no refresh token to a person who
  // has approved Conn before.
  google: { label: 'Google', params: { access_type: 'offline', prompt: 'consent' } },
  // GitHub gives a refresh token for the offline_access scope instead.
  github: { label: 'GitHub', params: {} },
};

// The page is opened by the system, which would run other kinds of address.
function isWebPage(address) {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url?.protocol === 'https:' || (url?.protocol === 'http:' && url.hostname === '127.0.0.1');
}

// conn-server.js words its own errors for people. The ones fetch throws are not.
const wordsOf = (err) => (err?.name === 'Error' && err.message ? err.message : 'Could not reach the Conn server. Try again.');

function refusal({ status, body }) {
  if (status === 401 && body?.error === 'key') return 'The Conn server did not accept the key.';
  if (status === 429) return 'The Conn server is busy. Try again in a minute.';
  return `The Conn server could not finish the sign-in (${status}). Try again.`;
}

/* sealer() is the vault, or null while it is closed. moved(id, next) puts a
   grant's new id where the old one was saved, null taking it away, and answers
   false when no server holds the old one any more. */
function createSignIns({ sealer, moved }) {
  let api = null;
  // grant id -> { token, expires }, and the refresh its callers are waiting on.
  const access = new Map();
  const refreshing = new Map();

  function accessOf(body) {
    if (typeof body?.access_token !== 'string' || !TOKEN.test(body.access_token)) return null;
    return { token: body.access_token, expires: Date.now() + (Number(body.expires_in) || 0) * 1000 };
  }

  const refreshOf = (body) => (typeof body?.refresh_token === 'string' && TOKEN.test(body.refresh_token) ? body.refresh_token : null);

  function drop(id) {
    access.delete(id);
    sealer()?.drop(id);
  }

  // Resolves { grant }, the id to save with the server, or { error }.
  async function signIn(name, { via, scopes, name: title }, signal) {
    if (!sealer()) return { error: NO_VAULT };
    const { label, params } = PROVIDERS[via];
    if (!api) return { error: 'Set a Conn server first.' };
    let traded;
    try {
      const offer = (await api.offers())?.[via];
      if (!offer?.clientId || !isWebPage(offer.authorize)) return { error: `The Conn server does not offer ${label} sign-in.` };
      const approved = await authorizeInBrowser({
        authorize: offer.authorize, clientId: offer.clientId, scopes, params,
        callback: '/mcp/oauth', done: `Return to Conn to finish connecting ${title}.`,
        openExternal: api.openExternal, signal,
      });
      if (!approved) return { error: `${label} sign-in was cancelled or timed out. Try again.` };
      traded = await api.trade(via, { grant_type: 'authorization_code', ...approved });
    } catch (err) {
      return { error: wordsOf(err) };
    }
    if (signal.aborted) return { error: `${label} sign-in was cancelled or timed out. Try again.` };
    if (traded.status !== 200) {
      return { error: traded.body?.error === 'invalid_grant' ? `${label} did not accept the sign-in. Try again.` : refusal(traded) };
    }
    const token = accessOf(traded.body);
    const refresh = refreshOf(traded.body);
    if (!token || !refresh) return { error: `${label} did not give Conn lasting access. Try again.` };
    const grant = sealer()?.seal(name, { refresh });
    if (!grant) return { error: NO_VAULT };
    access.set(grant, token);
    return { grant };
  }

  async function refreshed(id, name, via) {
    const { label } = PROVIDERS[via];
    const refresh = sealer()?.open(id)?.refresh;
    if (!refresh) return { error: NO_VAULT };
    if (!api) return { error: 'Set a Conn server first.' };
    let traded;
    try {
      traded = await api.trade(via, { grant_type: 'refresh_token', refresh_token: refresh });
    } catch (err) {
      return { error: wordsOf(err) };
    }
    if (traded.body?.error === 'invalid_grant') {
      moved(id, null);
      drop(id);
      return { error: `${label} ended this sign-in. Sign in to ${name} again from Marketplace.` };
    }
    const token = traded.status === 200 ? accessOf(traded.body) : null;
    if (!token) return { error: refusal(traded) };
    // A provider that hands out a new refresh token may stop taking the old one.
    const next = refreshOf(traded.body);
    const grant = next && next !== refresh ? sealer()?.seal(name, { refresh: next }) : null;
    if (!moved(id, grant || id)) {
      // Removed or signed in again while the provider was answering.
      if (grant) drop(grant);
      return { error: `The ${name} connection changed. Try again.` };
    }
    if (grant) drop(id);
    access.set(grant || id, token);
    return token;
  }

  // Resolves { token, expires } or { error }. fresh is for a token the server
  // turned down before its time.
  function token(id, name, via, fresh) {
    if (refreshing.has(id)) return refreshing.get(id);
    const kept = access.get(id);
    if (!fresh && kept && kept.expires - EARLY > Date.now()) return Promise.resolve(kept);
    const asking = refreshed(id, name, via).finally(() => refreshing.delete(id));
    refreshing.set(id, asking);
    return asking;
  }

  return { use(next) { api = next; }, signIn, token, drop };
}

module.exports = { createSignIns, EARLY };
