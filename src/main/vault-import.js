'use strict';
/* Logins from a password manager's CSV export (docs/plans/vault/plan.md,
   phase 5): Chrome, 1Password, Bitwarden and Safari, told apart by their
   header row. Read in main; nothing of the file reaches the window. */
const { siteOf, hostOf } = require('../shared/vault-kinds');

// RFC 4180, with quoted fields that may hold commas, quotes and newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

// Each column a login needs, by the names the four exports give it.
const COLUMNS = {
  name: ['name', 'title'],
  site: ['url', 'login_uri', 'website', 'web site', 'login url'],
  username: ['username', 'login_username', 'user name', 'email'],
  password: ['password', 'login_password'],
  type: ['type'],
};

function loginsFrom(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: 'That file has no logins in it.' };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, header.findIndex((h) => names.includes(h))]));
  if (col.site < 0 || col.password < 0) {
    return { error: 'This isn’t a passwords export Conn can read. It needs a site and a password column, as Chrome, 1Password, Bitwarden and Safari exports have.' };
  }
  const logins = [];
  let skipped = 0;
  for (const cells of rows.slice(1)) {
    const at = (key) => (col[key] >= 0 ? (cells[col[key]] ?? '').trim() : '');
    // Bitwarden exports cards and notes too, as other types.
    if (col.type >= 0 && at('type') && at('type').toLowerCase() !== 'login') { skipped++; continue; }
    const site = siteOf(at('site').split(/[\s,]+/)[0]);
    const password = col.password >= 0 ? cells[col.password] ?? '' : '';
    if (!site || !password) { skipped++; continue; }
    const name = (at('name') || hostOf(site)).replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 80).trim() || hostOf(site);
    logins.push({ name, site, username: at('username').slice(0, 256), password });
  }
  return { logins, skipped };
}

module.exports = { parseCsv, loginsFrom };
