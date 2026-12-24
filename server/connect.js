'use strict';

/* Signs people in to apps that only talk to a registered client.

   Most MCP servers let Conn register itself. Google's and GitHub's do not:
   they want a client ID and its secret. The secret stays here. Conn runs the browser step
   on the person's own computer with a PKCE verifier only it knows, then posts
   the code here; the secret is added, the provider's answer goes back, and
   nothing is kept or logged. Refreshing a token works the same way. The app's
   own traffic never comes near this server. */

const MAX_ANSWER = 64_000;
const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d{1,5}\/[\w/-]{0,64}$/;
const VALUE = /^[\x21-\x7e]{1,4096}$/;

const PROVIDERS = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
  },
};

// GitHub answers 200 to a code or refresh token it turns down, with an error of
// its own in the body. Conn is told the same way as for everyone else.
const TURNED_DOWN = new Set(['bad_verification_code', 'bad_refresh_token']);

function answerOf(status, body) {
  if (status !== 200 || typeof body?.error !== 'string') return { status, body };
  return { status: 400, body: { error: TURNED_DOWN.has(body.error) ? 'invalid_grant' : body.error } };
}

// The two requests there are, and exactly the fields each carries.
const GRANTS = {
  authorization_code: {
    code: (v) => VALUE.test(v),
    code_verifier: (v) => /^[\w.~-]{43,128}$/.test(v),
    redirect_uri: (v) => LOOPBACK.test(v),
  },
  refresh_token: {
    refresh_token: (v) => VALUE.test(v),
  },
};

function fromEnv(env = process.env) {
  const out = {};
  for (const name of Object.keys(PROVIDERS)) {
    const clientId = env[`${name.toUpperCase()}_CLIENT_ID`]?.trim();
    const clientSecret = env[`${name.toUpperCase()}_CLIENT_SECRET`]?.trim();
    if (clientId && clientSecret) out[name] = { clientId, clientSecret };
    else if (clientId || clientSecret) console.warn(`${name} sign-in is off: it needs both a client ID and a client secret`);
  }
  return out;
}

function formOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = Object.hasOwn(GRANTS, body.grant_type) ? GRANTS[body.grant_type] : null;
  if (!fields || Object.keys(body).length !== Object.keys(fields).length + 1) return null;
  const form = new URLSearchParams({ grant_type: body.grant_type });
  for (const [name, ok] of Object.entries(fields)) {
    if (typeof body[name] !== 'string' || !ok(body[name])) return null;
    form.set(name, body[name]);
  }
  return form;
}

function createConnect({ clients, providers = PROVIDERS }) {
  return {
    // What this server can sign people in to. Client IDs are public.
    offers() {
      return Object.fromEntries(Object.entries(clients).map(([name, { clientId }]) => [
        name, { clientId, authorize: providers[name].authorize },
      ]));
    },
    async token(name, body) {
      if (!Object.hasOwn(clients, name)) return { status: 404, body: { error: 'unknown_provider' } };
      const form = formOf(body);
      if (!form) return { status: 400, body: { error: 'invalid_request' } };
      form.set('client_id', clients[name].clientId);
      form.set('client_secret', clients[name].clientSecret);
      try {
        const res = await fetch(providers[name].token, {
          method: 'POST', headers: { accept: 'application/json' }, body: form, redirect: 'manual', signal: AbortSignal.timeout(15_000),
        });
        if (res.status < 200 || (res.status >= 300 && res.status < 400)) throw new Error('moved');
        const text = await res.text();
        if (text.length > MAX_ANSWER) throw new Error('too long');
        return answerOf(res.status, JSON.parse(text));
      } catch {
        return { status: 502, body: { error: 'provider_unreachable' } };
      }
    },
  };
}

module.exports = { createConnect, fromEnv, PROVIDERS };
