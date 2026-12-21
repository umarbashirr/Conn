'use strict';

/* Keeps vault values out of what Conn shows, sends to the phone and writes
   to disk. Values never go to the model on purpose; this catches the ones
   an agent prints anyway, such as `echo $STRIPE_KEY`. A value split across
   two terminal chunks gets through, so this is a backstop, not the guard.

   `values` returns [{ name, value }]. An object comes back as it was unless
   a string in it held a value, and then as a copy with that string changed. */
function createRedactor(values) {
  function text(s, found) {
    let out = s;
    for (const { name, value } of found) {
      if (out.includes(value)) out = out.split(value).join(`[vault: ${name}]`);
    }
    return out;
  }

  function walk(x, found, depth) {
    if (typeof x === 'string') return text(x, found);
    if (!x || typeof x !== 'object' || depth > 40) return x;
    if (Buffer.isBuffer(x) || ArrayBuffer.isView(x)) return x;
    let copy = null;
    const keys = Array.isArray(x) ? x.keys() : Object.keys(x);
    for (const key of keys) {
      const was = x[key];
      const now = walk(was, found, depth + 1);
      if (now !== was) {
        copy ||= Array.isArray(x) ? [...x] : { ...x };
        copy[key] = now;
      }
    }
    return copy || x;
  }

  return function redact(payload) {
    const found = values();
    return found.length ? walk(payload, found, 0) : payload;
  };
}

module.exports = { createRedactor };
