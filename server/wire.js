'use strict';

/* What both forms of the server hold to: the Node one (index.js and relay.js)
   and the Cloudflare one (worker.mjs). */

const crypto = require('crypto');

// A full-size sealed frame of the phone link, with room to spare
// (MAX_SEALED_BYTES in src/shared/phone-seal.js).
const MAX_FRAME = 1_500_000;
const MAX_BODY = 16_000;
const SECRET = /^[0-9a-f]{64}$/;
const FIRST_FRAME_MS = 5_000;
const ACCEPT_MS = 10_000;
// One phone is linked at a time. The rest is room for one that is moving
// between networks while its old socket has yet to die.
const PHONES_PER_ROOM = 4;
const MAX_ROOMS = 10_000;
const SOCKETS_PER_ADDRESS = 100;

// A phone names the room it wants. The computer does too, so that a server
// made of many machines can send both to the same one; the secret that owns
// the room is only ever in the first frame.
const SOCKET = /^\/v1\/(phone|host|accept)\/([0-9a-f]{64})$/;
const TOKEN = /^\/v1\/connect\/([a-z]{1,20})\/token$/;

const CLOSE = {
  replaced: [4000, 'replaced'],
  key: [4401, 'key'],
  away: [4404, 'away'],
  bad: [4400, 'bad frame'],
  busy: [4429, 'busy'],
};

const roomOf = (secret) => crypto.createHash('sha256').update(secret).digest('hex');

function same(a, b) {
  const digest = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

// Who an address counts as. A home is handed a whole /64 of IPv6 addresses, so
// all of it is one, or each address in it would have limits of its own.
function placeOf(address) {
  const v4 = /^::ffff:([\d.]+)$/i.exec(address);
  if (v4) return v4[1];
  if (!address.includes(':')) return address;
  const [head, tail] = address.split('%')[0].split('::').map((part) => part.split(':').filter(Boolean));
  const zeros = tail ? Math.max(0, 8 - head.length - tail.length) : 0;
  const groups = [...head, ...Array(zeros).fill('0'), ...(tail || [])];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

const keyOf = (env) => env.CONN_SERVER_KEY?.trim() || '';
const NO_KEY = 'CONN_SERVER_KEY is not set, so anyone who finds this address can use this server. See "Limit who can use it" in README.md.';

// A code a socket may close with. The reserved ones only ever describe a
// close that had no code, and sending one is refused.
function sendable(code) {
  return (code >= 3000 && code <= 4999) || (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code));
}

// The computer's first frame, or null for anything else.
function firstFrame(text) {
  let frame = null;
  try { frame = JSON.parse(text); } catch { return null; }
  return frame && typeof frame === 'object' && typeof frame.secret === 'string' && SECRET.test(frame.secret) ? frame : null;
}

module.exports = {
  MAX_FRAME, MAX_BODY, FIRST_FRAME_MS, ACCEPT_MS, PHONES_PER_ROOM, MAX_ROOMS, SOCKETS_PER_ADDRESS,
  SOCKET, TOKEN, CLOSE, NO_KEY, keyOf, placeOf, roomOf, same, sendable, firstFrame,
};
