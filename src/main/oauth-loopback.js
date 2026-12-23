'use strict';

const { randomBytes, createHash } = require('crypto');
const { createServer } = require('http');
const { capabilityMatches } = require('./app-connection');

/* The browser step of an OAuth sign-in: opens the provider's page and waits on
   loopback for the code it sends back. Resolves { code, code_verifier,
   redirect_uri }, or null when the signal aborts or the person says no.

   Bind only on loopback and use an ephemeral port so two windows can sign in
   independently. The callback and token exchange both belong to this attempt.
   `done` is what the browser tab says once the person is finished there. */
async function authorizeInBrowser({ authorize, clientId, scopes, params, callback, done, openExternal, signal }) {
  const state = randomBytes(32).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  let resolveCode;
  const code = new Promise((resolve) => { resolveCode = resolve; });
  const server = createServer((req, res) => {
    const address = server.address();
    if (!address || req.method !== 'GET' || req.headers.host !== `127.0.0.1:${address.port}` || !req.url?.startsWith(callback + '?')) {
      res.writeHead(404).end();
      return;
    }
    const answer = new URLSearchParams(req.url.slice(callback.length + 1));
    if (!capabilityMatches(state, answer.get('state'))) {
      res.writeHead(400).end('Invalid authorization state.');
      return;
    }
    const value = answer.has('error') ? null : answer.get('code');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      Connection: 'close',
    }).end(done);
    resolveCode(value);
  });
  const abort = () => resolveCode(null);
  signal.addEventListener('abort', abort, { once: true });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const redirect_uri = `http://127.0.0.1:${server.address().port}${callback}`;
    const url = new URL(authorize);
    url.search = new URLSearchParams({
      ...params, client_id: clientId, redirect_uri, state, response_type: 'code', scope: scopes.join(' '),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    if (signal.aborted) return null;
    await openExternal(url.href);
    const value = await code;
    return value ? { code: value, code_verifier: verifier, redirect_uri } : null;
  } finally {
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeIdleConnections();
  }
}

module.exports = { authorizeInBrowser };
