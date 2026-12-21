'use strict';
/* The kinds of vault item agents can use, shared by main and Settings.
   Each kind seals its secret part and keeps a `meta` the agent may read. */

const CONTACT_FIELDS = ['name', 'email', 'phone', 'address1', 'address2', 'city', 'region', 'postal', 'country'];
const CARD_FIELDS = ['number', 'name', 'expMonth', 'expYear', 'cvc'];

// The fields vault_fill can put into a page, per kind.
const FILL_FIELDS = {
  login: ['username', 'password'],
  contact: CONTACT_FIELDS,
  card: ['number', 'name', 'expiry', 'expMonth', 'expYear', 'cvc'],
};

const LABELS = {
  name: 'Full name', email: 'Email', phone: 'Phone', address1: 'Address', address2: 'Address line 2',
  city: 'City', region: 'State or region', postal: 'Postal code', country: 'Country',
  number: 'Card number', expMonth: 'Expiry month', expYear: 'Expiry year', cvc: 'Security code',
  expiry: 'Expiry (MM/YY)', username: 'Username', password: 'Password',
};

// The origin a login belongs to, from whatever the person typed: a bare
// host gets https. Only http and https count.
function siteOf(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

const hostOf = (origin) => {
  try { return new URL(origin).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
};

/* Whether a page belongs to the site a login was saved for: the same host,
   or one of them a subdomain of the other (accounts.example.com for
   example.com). Anything else, a lookalike such as examp1e.com included, is
   not, and the person is asked first. A login saved for https is never sent
   to plain http. */
function sameSite(saved, page) {
  const a = hostOf(saved);
  const b = hostOf(page);
  if (!a || !b) return false;
  if (new URL(saved).protocol === 'https:' && new URL(page).protocol !== 'https:') return false;
  return a === b || b.endsWith(`.${a}`) || a.endsWith(`.${b}`);
}

const digits = (s) => String(s ?? '').replace(/[\s-]/g, '');

function luhn(number) {
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

function cardBrand(number) {
  if (/^4/.test(number)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(number)) return 'Mastercard';
  if (/^3[47]/.test(number)) return 'Amex';
  if (/^6(011|5)/.test(number)) return 'Discover';
  if (/^35/.test(number)) return 'JCB';
  if (/^3(0[0-5]|[68])/.test(number)) return 'Diners';
  if (/^(60|65|81|82|508|353|356)/.test(number)) return 'RuPay';
  return 'Card';
}

// What an item is called in a list and on an approval card.
function describe(entry) {
  if (entry.kind === 'login') return `${entry.name} (${hostOf(entry.meta?.site)}${entry.meta?.username ? `, ${entry.meta.username}` : ''})`;
  if (entry.kind === 'card') return `${entry.name} (${entry.meta?.brand} ending ${entry.meta?.last4})`;
  if (entry.kind === 'secret') return `${entry.name} ($${entry.meta?.env})`;
  return entry.name;
}

module.exports = {
  CONTACT_FIELDS, CARD_FIELDS, FILL_FIELDS, LABELS, siteOf, hostOf, sameSite, digits, luhn, cardBrand, describe,
};
