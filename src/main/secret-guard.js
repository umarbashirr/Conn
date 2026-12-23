'use strict';
/* What keeps a filled secret out of what an agent reads back from the page.

   vault_fill never tells the agent a value, but the value is then in the
   page, where a script, the page's HTML or a picture could show it. While the
   document still holds one, the tools that can read anything are refused, and
   from then on every result from that tab has the values taken out, however
   short they are and in the encodings a script would reach for first.

   One guard per tab. It holds the values in memory only, for as long as the
   tab lives, and nothing it returns contains one. */

// Tools that hand back whatever the page holds.
const READS_ALL = new Set(['evaluate', 'html', 'record']);
const HELD = 'This page still holds something filled from the vault, so it cannot be read this way. Use a snapshot, text or a screenshot; scripts and HTML work again once the form is gone.';
const SELECTOR = 'A selector on a field\'s value is not allowed while the page holds something filled from the vault. Use a ref from a snapshot.';
const COPY = 'Copying is not allowed while the page holds something filled from the vault.';

// Short values match ordinary text by chance: a city, a security code, a
// username like "admin". Those are hidden in their field and not elsewhere.
const EVERYWHERE = new Set(['password', 'number', 'code']);
const LONG_ONLY = new Set(['username', 'email', 'phone', 'address1']);
function spreads(field, value) {
  if (EVERYWHERE.has(field)) return value.length >= 4;
  return LONG_ONLY.has(field) && value.length >= 6 && /[@\d]/.test(value);
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A value as text a result could carry it in.
function formsOf(value) {
  const b64 = Buffer.from(value, 'utf8').toString('base64');
  return [...new Set([
    value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1), b64, b64.replace(/=+$/, ''),
    Buffer.from(value, 'utf8').toString('hex'), [...value].reverse().join(''),
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  ])].filter((f) => f.length >= 4).sort((a, b) => b.length - a.length);
}

class SecretGuard {
  constructor() {
    this.items = [];     // { label, value, re }
    this.holding = false; // the document still has one of them
  }

  // `field` is the vault's name for it, `label` what a reader sees instead.
  add(label, field, value) {
    this.holding = true;
    if (typeof value !== 'string' || !spreads(field, value)) return;
    if (this.items.some((i) => i.value === value)) return;
    // A card number is written in groups wherever a page shows it.
    const forms = formsOf(value).map(escape);
    if (field === 'number') forms.unshift([...value].join('[\\s-]?'));
    this.items.push({ label, value, re: new RegExp(forms.join('|'), 'g') });
  }

  // Values the page is searched for before a picture or a script is allowed.
  get values() { return this.items.map((i) => i.value); }

  // Why this call may not run now, or null.
  refuses(tool, args = {}) {
    if (!this.holding) return null;
    if (READS_ALL.has(tool) && !(tool === 'record' && args?.action === 'stop')) return HELD;
    if (tool === 'press' && /(?:ctrl|control|meta|cmd)\+(?:shift\+)?[cx]$/i.test(String(args?.key || ''))) return COPY;
    for (const v of [args?.target, args?.selector, args?.from, args?.to]) {
      if (typeof v === 'string' && /\[\s*value|:has\(|:valid|:invalid|:in-range/i.test(v)) return SELECTOR;
    }
    return null;
  }

  text(s) {
    let out = s;
    for (const { label, re } of this.items) out = out.replace(re, `[vault: ${label}]`);
    return out;
  }

  // A result with every value taken out, or the same object when it had none.
  scrub(x, depth = 0) {
    if (!this.items.length) return x;
    if (typeof x === 'string') return this.text(x);
    if (!x || typeof x !== 'object' || depth > 40 || Buffer.isBuffer(x)) return x;
    let copy = null;
    for (const key of Object.keys(x)) {
      const now = this.scrub(x[key], depth + 1);
      if (now !== x[key]) { copy ||= Array.isArray(x) ? [...x] : { ...x }; copy[key] = now; }
    }
    return copy || x;
  }
}

module.exports = { SecretGuard, spreads, formsOf };
