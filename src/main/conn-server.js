'use strict';

/* The Conn server this computer uses, if any (server/ in this repo). It does
   two things, each off until the person asks for it: passes a paired phone on
   to this computer from another network, and signs in to apps that need a
   registered client. The address is the person's own, or the one this build
   was packaged with. */

const OFFERS_TTL = 5 * 60 * 1000;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// The origin of an address someone typed, or an error to show them. Plain
// http is for a server on this computer: a key or a sign-in code sent any
// further would cross the network in the clear.
function parseAddress(raw) {
  const text = String(raw || '').trim();
  if (!text) return { origin: null };
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { error: 'That is not a server address.' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.has(url.hostname))) {
    return { error: 'The address has to start with https://' };
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    return { error: 'Enter only the address, such as https://conn.example.com' };
  }
  return { origin: url.origin };
}

function createConnServer({ settings, fallback = '', request = (...args) => fetch(...args) }) {
  let kept = null;

  function current() {
    const { url, key, away } = settings();
    const { origin, error } = parseAddress(url || fallback);
    return { origin: origin || null, key: String(key || '').trim(), away: !!away, error: error || null, own: !!url };
  }

  function headers({ key }) {
    return key ? { 'x-conn-key': key } : {};
  }

  // What the server can sign in to: { google: { clientId, authorize } }.
  async function offers() {
    const now = current();
    if (!now.origin) return {};
    const id = `${now.origin}\0${now.key}`;
    if (kept?.id === id && Date.now() - kept.at < OFFERS_TTL) return kept.providers;
    const res = await request(`${now.origin}/v1/connect`, {
      headers: headers(now), redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) throw new Error('The Conn server did not accept the key.');
    if (!res.ok) throw new Error(`The Conn server answered ${res.status}.`);
    const { providers } = await res.json();
    kept = { id, at: Date.now(), providers: providers && typeof providers === 'object' ? providers : {} };
    return kept.providers;
  }

  // One trade with a provider: a code, or a refresh token, for an access token.
  async function trade(provider, body) {
    const now = current();
    if (!now.origin) throw new Error('Set a Conn server in Settings > Phone first.');
    const res = await request(`${now.origin}/v1/connect/${provider}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers(now) },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  return {
    current,
    offers,
    trade,
    async status() {
      const { origin, error, own, key, away } = current();
      const out = { origin, own, away, hasKey: !!key, connect: [], error };
      if (!origin) return out;
      try {
        out.connect = Object.keys(await offers());
      } catch (err) {
        out.error = /^The Conn server/.test(err.message) ? err.message : 'Could not reach the Conn server.';
      }
      return out;
    },
  };
}

module.exports = { createConnServer, parseAddress };
