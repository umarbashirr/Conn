'use strict';

// The phone link's seal (docs/plans/phone/protocol.md, "Sealing"). The
// desktop gate and the phone app both run this file, so it stays pure
// JavaScript: the Expo app gets no native module, and Electron's BoringSSL
// has neither XSalsa20 nor ChaCha20-Poly1305 to offer the desktop anyway.

const { xsalsa20poly1305 } = require('@noble/ciphers/salsa');
const { hkdf } = require('@noble/hashes/hkdf');
const { sha256, sha512 } = require('@noble/hashes/sha2');
const { MAX_FRAME_BYTES } = require('./phone-wire');

const VERSION = 2;
const SALT = 'conn-phone-link v2';
const NONCE_BYTES = 24;
const KEY_BYTES = 32;
const TAG_BYTES = 16;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DIGIT = new Int16Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i += 1) DIGIT[ALPHABET.charCodeAt(i)] = i;

const CODE = Uint8Array.from(ALPHABET, (ch) => ch.charCodeAt(0));
const PAD = 61; // '='

// Node's Buffer where there is one (the desktop); the phone has none.
const NodeBuffer = typeof globalThis.Buffer === 'function' ? globalThis.Buffer : null;

// Written into ASCII bytes and decoded once: building the string a piece at
// a time is several times slower on a megabyte.
function toBase64(bytes) {
  if (NodeBuffer) return NodeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('base64');
  const out = new Uint8Array(4 * Math.ceil(bytes.length / 3));
  const whole = bytes.length - (bytes.length % 3);
  let o = 0;
  for (let i = 0; i < whole; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[o++] = CODE[v >> 18];
    out[o++] = CODE[(v >> 12) & 63];
    out[o++] = CODE[(v >> 6) & 63];
    out[o++] = CODE[v & 63];
  }
  const rest = bytes.length - whole;
  if (rest > 0) {
    const v = (bytes[whole] << 16) | (rest === 2 ? bytes[whole + 1] << 8 : 0);
    out[o++] = CODE[v >> 18];
    out[o++] = CODE[(v >> 12) & 63];
    out[o++] = rest === 2 ? CODE[(v >> 6) & 63] : PAD;
    out[o++] = PAD;
  }
  return fromUtf8.decode(out);
}

function fromBase64(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0) return null;
  let pad = 0;
  if (text.endsWith('==')) pad = 2;
  else if (text.endsWith('=')) pad = 1;
  const size = (text.length / 4) * 3 - pad;
  if (NodeBuffer) {
    // Buffer skips characters outside the alphabet, so a short result is a
    // bad one. A regex over a megabyte costs more than the cipher.
    const bytes = NodeBuffer.from(text, 'base64');
    return bytes.length === size ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) : null;
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const last = i + 4 === text.length;
    const a = digit(text, i);
    const b = digit(text, i + 1);
    const c = last && pad === 2 ? 0 : digit(text, i + 2);
    const d = last && pad >= 1 ? 0 : digit(text, i + 3);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const v = (a << 18) | (b << 12) | (c << 6) | d;
    out[o++] = v >> 16;
    if (o < out.length) out[o++] = (v >> 8) & 255;
    if (o < out.length) out[o++] = v & 255;
  }
  return out;
}

function digit(text, at) {
  const code = text.charCodeAt(at);
  return code < 128 ? DIGIT[code] : -1;
}

// React Native's Hermes has no crypto.getRandomValues. There the phone falls
// back to SHA-512 over a seed of the clock and Math.random plus a counter:
// its nonces only have to be unique under one key, and every key already
// carries the desktop's random hello.
function makeRandom() {
  const system = globalThis.crypto;
  if (system && typeof system.getRandomValues === 'function') {
    return (n) => system.getRandomValues(new Uint8Array(n));
  }
  const clock = globalThis.performance && typeof globalThis.performance.now === 'function'
    ? globalThis.performance.now() : 0;
  const seed = sha512(utf8.encode(
    `${Date.now()}:${clock}:${Math.random()}:${Math.random()}:${Math.random()}:${Math.random()}`,
  ));
  let count = 0;
  return (n) => {
    count += 1;
    const block = new Uint8Array(seed.length + 8);
    block.set(seed);
    new DataView(block.buffer).setFloat64(seed.length, count);
    return sha512(block).slice(0, n);
  };
}

const randomBytes = makeRandom();

function linkKey(token, helloNonce, firstNonce) {
  const info = new Uint8Array(NONCE_BYTES * 2);
  info.set(helloNonce, 0);
  info.set(firstNonce, NONCE_BYTES);
  return hkdf(sha256, utf8.encode(token), utf8.encode(SALT), info, KEY_BYTES);
}

function isSealed(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && value.op === 'sealed' && typeof value.n === 'string' && typeof value.c === 'string'
    && Object.keys(value).length === 3;
}

function nonceOf(text) {
  const bytes = fromBase64(text);
  return bytes && bytes.length === NONCE_BYTES ? bytes : null;
}

/**
 * One connection's seal: its key, and how many frames each side has sent.
 * `open` returns null for a frame that does not open, is out of order or is
 * a replay; the caller closes the link.
 */
function makeLink(key) {
  let sent = 0;
  let heard = 0;
  function sealText(json, nonce = randomBytes(NONCE_BYTES)) {
    const body = utf8.encode(`{"s":${sent},"f":${json}}`);
    sent += 1;
    const box = xsalsa20poly1305(key, nonce).encrypt(body);
    return { op: 'sealed', n: toBase64(nonce), c: toBase64(box) };
  }
  return {
    sealText,
    seal(frame) {
      return sealText(JSON.stringify(frame));
    },
    open(wire) {
      if (!isSealed(wire)) return null;
      const nonce = nonceOf(wire.n);
      const box = fromBase64(wire.c);
      if (!nonce || !box || box.length < TAG_BYTES) return null;
      let body;
      try {
        body = JSON.parse(fromUtf8.decode(xsalsa20poly1305(key, nonce).decrypt(box)));
      } catch {
        return null;
      }
      if (!body || typeof body !== 'object' || body.s !== heard) return null;
      const frame = body.f;
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return null;
      heard += 1;
      return frame;
    },
  };
}

// Desktop: the clear frame that opens every connection.
function makeHello() {
  return { op: 'hello', v: VERSION, n: toBase64(randomBytes(NONCE_BYTES)) };
}

// Phone: answer a hello. Returns the link and the sealed auth frame to send,
// or null when the hello is not one.
function answerHello(token, hello) {
  if (!hello || hello.op !== 'hello' || hello.v !== VERSION) return null;
  const helloNonce = nonceOf(hello.n);
  if (!helloNonce) return null;
  const first = randomBytes(NONCE_BYTES);
  const link = makeLink(linkKey(token, helloNonce, first));
  return { link, auth: link.sealText('{"op":"auth"}', first) };
}

// Desktop: open the phone's first frame against the hello it was sent.
// Returns the link when the frame is a sealed auth under this token.
function acceptAuth(token, hello, wire) {
  if (!isSealed(wire)) return null;
  const helloNonce = nonceOf(hello.n);
  const first = nonceOf(wire.n);
  if (!helloNonce || !first) return null;
  const link = makeLink(linkKey(token, helloNonce, first));
  const frame = link.open(wire);
  if (!frame || frame.op !== 'auth' || Object.keys(frame).length !== 1) return null;
  return link;
}

// The largest wire frame a sealed inner frame of `bytes` can make.
function sealedBytes(bytes) {
  const body = bytes + 32 + TAG_BYTES;
  return 4 * Math.ceil(body / 3) + 4 * Math.ceil(NONCE_BYTES / 3) + 32;
}

// The gate's limit for one frame on the wire: a full-size frame, sealed.
const MAX_SEALED_BYTES = sealedBytes(MAX_FRAME_BYTES);

module.exports = {
  MAX_SEALED_BYTES,
  makeHello,
  answerHello,
  acceptAuth,
  makeLink,
  linkKey,
  isSealed,
  toBase64,
  fromBase64,
};
