'use strict';

/* This computer's side of a Conn server's relay (server/relay.js). One
   control socket goes out and stays open, so nothing has to be let in through
   a router. For each phone the server announces, a second socket goes out and
   is handed to the phone gate, which treats it as it does one from the Wi-Fi:
   same hello, same seal, same checks. Webhooks (hooks.js) come over a control
   socket of their own, as frames on it. */

const crypto = require('crypto');
const { WebSocket } = require('ws');
const { MAX_SEALED_BYTES } = require('../shared/phone-seal');

const FIRST_WAIT = 1_000;
const LONGEST_WAIT = 30_000;
// The server said no, and will until something is changed there or here.
const REFUSED_WAIT = 60_000;
const DIAL_MS = 10_000;
// A server silent through two of these pings is gone. The ping comes from here,
// not from the server, so that a server can sleep while nobody talks.
const BEAT_MS = 30_000;
const SILENT_MS = 70_000;

const roomOf = (secret) => crypto.createHash('sha256').update(secret).digest('hex');
const wsOrigin = (origin) => origin.replace(/^http/, 'ws');
const relayUrl = (origin, secret) => `${wsOrigin(origin)}/v1/phone/${roomOf(secret)}`;

function startPhoneRelay({ origin, key, secret, onPhone, onHook, onState }) {
  const base = wsOrigin(origin);
  const options = { handshakeTimeout: DIAL_MS, maxPayload: MAX_SEALED_BYTES, perMessageDeflate: false };
  let stopped = false;
  let control = null;
  let retry = null;
  let wait = FIRST_WAIT;
  let state = 'connecting';

  function say(next) {
    if (state === next || stopped) return;
    state = next;
    onState?.(state);
  }

  function open() {
    retry = null;
    const socket = new WebSocket(`${base}/v1/host/${roomOf(secret)}`, options);
    control = socket;
    let silent = null;
    let beat = null;
    const alive = () => {
      clearTimeout(silent);
      silent = setTimeout(() => socket.terminate(), SILENT_MS);
    };
    socket.on('open', () => {
      alive();
      beat = setInterval(() => socket.ping(), BEAT_MS);
      socket.send(JSON.stringify({ op: 'host', secret, ...(key && { key }) }));
    });
    socket.on('ping', alive);
    socket.on('pong', alive);
    socket.on('error', () => {});
    socket.on('message', (data) => {
      alive();
      let frame;
      try { frame = JSON.parse(data.toString()); } catch { return; }
      if (frame?.op === 'ready') {
        wait = FIRST_WAIT;
        say('ready');
      } else if (frame?.op === 'phone' && onPhone && typeof frame.id === 'string') accept(frame.id);
      else if (frame?.op === 'hook' && onHook && typeof frame.id === 'string') {
        const status = onHook({ token: String(frame.token), headers: frame.headers || {}, body: Buffer.from(String(frame.body || ''), 'base64') });
        socket.send(JSON.stringify({ op: 'hooked', id: frame.id, status }));
      }
    });
    socket.on('close', (code) => {
      clearTimeout(silent);
      clearInterval(beat);
      if (stopped || control !== socket) return;
      control = null;
      const refused = code === 4401;
      say(refused ? 'refused' : 'down');
      // Every computer loses a restarted server at once; they should not all
      // come back in the same instant.
      retry = setTimeout(open, refused ? REFUSED_WAIT : wait * (0.5 + Math.random()));
      wait = Math.min(wait * 2, LONGEST_WAIT);
    });
  }

  function accept(id) {
    const socket = new WebSocket(`${base}/v1/accept/${roomOf(secret)}`, options);
    socket.on('error', () => {});
    socket.on('open', () => socket.send(JSON.stringify({ op: 'accept', secret, id })));
    // The server's one word of its own. From the next frame on it is the phone.
    socket.once('message', (data) => {
      let frame = null;
      try { frame = JSON.parse(data.toString()); } catch { /* not ours */ }
      if (stopped || frame?.op !== 'ok') socket.close();
      else onPhone(socket);
    });
  }

  open();
  return {
    url: relayUrl(origin, secret),
    state: () => state,
    stop() {
      stopped = true;
      clearTimeout(retry);
      control?.terminate();
      control = null;
    },
  };
}

module.exports = { startPhoneRelay };
