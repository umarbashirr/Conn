'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const kinds = require('../shared/vault-kinds');

const ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const LOCKED = 'Secure storage is unavailable. Unlock or enable your system keyring and reopen Conn.';
const MISSING = 'This credential no longer exists.';
// What a vault item is for. One without a kind is a plain credential that only
// Conn's own apps read. A secret is given to agents as an environment
// variable; a login, contact or card is filled into a page by vault_fill.
const KINDS = new Set(['secret', 'login', 'contact', 'card']);
// The kinds whose sealed part is a JSON object of fields.
const FIELDED = new Set(['contact', 'card']);
const FIELD_MAX = 256;
// What an agent-usable item is called while its details cannot be opened, and
// what its file says in the clear at all times.
const SEALED_NAME = 'Locked item';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// Names the agent or Conn itself depends on, which a secret may not replace.
const RESERVED = /^(PATH|HOME|USER|LOGNAME|SHELL|PWD|TERM|TMPDIR|LANG|NODE_OPTIONS|NODE_PATH|LD_.*|DYLD_.*|CONN_.*|CLAUDE_.*|CODEX_.*|ANTHROPIC_BASE_URL)$/;
// The most one session may carry. Linux refuses an environment string over
// 128 KiB, and every item's value is one string.
const ENV_TOTAL = 128 * 1024;

function accessOf(value) {
  if (value === undefined || value === 'all') return 'all';
  if (!Array.isArray(value) || value.length > 200) return null;
  const ids = [...new Set(value)];
  return ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 128) ? ids : null;
}

// Whether a chat may use an item: one without a teammate is the person's
// own, which gets the items shared with everyone.
function reaches(access, mate) {
  return access === 'all' || (!!mate && Array.isArray(access) && access.includes(mate));
}

function createVault(dir, safeStorage, platform = process.platform) {
  let unsealed = null;

  function available() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform !== 'linux') return true;
      const backend = safeStorage.getSelectedStorageBackend();
      return !!backend && backend !== 'basic_text' && backend !== 'unknown';
    } catch {
      return false;
    }
  }

  function checkDir(folder) {
    if (!fs.lstatSync(folder).isDirectory()) throw new Error('Expected a vault directory.');
  }

  function read(folder) {
    checkDir(folder);
    const file = path.join(folder, 'credential.json');
    if (!fs.lstatSync(file).isFile()) throw new Error('Expected a credential file.');
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof record?.name !== 'string' || typeof record?.sealed !== 'string' || !record.sealed) {
      throw new Error('Invalid credential file.');
    }
    return record;
  }

  const unseal = (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64'));
  const seal = (text) => safeStorage.encryptString(text).toString('base64');

  /* An agent-usable item's name and meta (a login's site and username, a
     card's brand and last digits) are sealed like its value: the file says
     only its kind and which teammates may use it. One saved before that has
     them in the clear until sealDetails() has been over it. */
  function detailsOf(record) {
    if (!record.kind) return { name: record.name };
    if (!record.details) return { name: record.name, meta: record.meta || {} };
    if (!available()) return null;
    try {
      const { name, meta } = JSON.parse(unseal(record.details));
      return typeof name === 'string' ? { name, meta: meta || {} } : null;
    } catch {
      return null;
    }
  }

  const recordOf = ({ name, sealed, app, kind, meta, access }) => (kind
    ? { name: SEALED_NAME, sealed, kind, meta: {}, access, details: seal(JSON.stringify({ name, meta })) }
    : { name, sealed, ...(app && { app }) });

  /* Seals the details of every item saved before they were. Each is read back
     through the keyring before its file is replaced, so one that cannot be
     opened again keeps the file it had. */
  function sealDetails() {
    if (!available()) return 0;
    let done = 0;
    let folders = [];
    try { checkDir(dir); folders = fs.readdirSync(dir); } catch { return 0; }
    for (const id of folders) {
      if (!ID.test(id)) continue;
      try {
        const folder = path.join(dir, id);
        const was = read(folder);
        if (!was.kind || was.details) continue;
        const next = recordOf(was);
        const back = JSON.parse(unseal(next.details));
        if (back.name !== was.name || JSON.stringify(back.meta) !== JSON.stringify(was.meta)) continue;
        write(folder, next);
        done++;
      } catch { /* left as it was */ }
    }
    if (done) unsealed = null;
    return done;
  }

  function write(folder, record) {
    const temporary = path.join(folder, `.write-${randomUUID()}`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, path.join(folder, 'credential.json'));
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }

  function list() {
    const entries = [];
    try {
      checkDir(dir);
      for (const folder of fs.readdirSync(dir, { withFileTypes: true })) {
        const id = folder.name;
        if (!folder.isDirectory() || !ID.test(id)) continue;
        try {
          const record = read(path.join(dir, id));
          const { app, kind, access } = record;
          const details = detailsOf(record);
          if (!details) entries.push({ id, name: SEALED_NAME, kind, meta: {}, access: access ?? 'all', unreadable: true });
          else entries.push({ id, name: details.name, ...(app && { app }), ...(kind && { kind, meta: details.meta, access: access ?? 'all' }) });
        } catch (err) {
          if (err.code !== 'ENOENT') entries.push({ id, name: 'Unreadable credential', unreadable: true });
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') return { error: 'Could not open the vault.' };
    }
    entries.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { available: available(), entries };
  }

  /* The meta an agent may read and the secret to seal, for one kind. `old`
     opens the item's current secret, for an edit that leaves fields empty. */
  function prepare(kind, input, id, old) {
    const meta = input.meta || {};
    if (kind === 'secret') {
      const env = typeof meta.env === 'string' ? meta.env.trim() : '';
      if (!ENV_NAME.test(env)) return { error: 'Name the variable with letters, digits and underscores, not starting with a digit.' };
      if (RESERVED.test(env)) return { error: `${env} is one Conn or the agent needs. Choose another name.` };
      if (typeof input.secret === 'string' && input.secret.includes('\0')) return { error: 'An environment variable cannot hold a NUL character.' };
      const clash = list().entries?.find((e) => e.kind === 'secret' && e.meta?.env === env && e.id !== id);
      if (clash) return { error: `“${clash.name}” already sets ${env}.` };
      return { meta: { env }, secret: input.secret };
    }
    if (kind === 'login') {
      const site = kinds.siteOf(meta.site);
      if (!site) return { error: 'Enter the site this login is for, such as example.com.' };
      const username = typeof meta.username === 'string' ? meta.username.trim() : '';
      if (username.length > FIELD_MAX) return { error: 'The username is too long.' };
      return { meta: { site, ...(username && { username }) }, secret: input.secret };
    }
    // Contact and card: fields, merged over the saved ones when editing.
    let was = {};
    if (old) { try { was = JSON.parse(old() || '{}'); } catch {} }
    const given = input.fields && typeof input.fields === 'object' ? input.fields : {};
    const names = kind === 'card' ? kinds.CARD_FIELDS : kinds.CONTACT_FIELDS;
    const fields = {};
    for (const name of names) {
      const value = typeof given[name] === 'string' ? given[name].trim() : '';
      if (value.length > FIELD_MAX) return { error: `${kinds.LABELS[name]} is too long.` };
      if (value || was[name]) fields[name] = value || was[name];
    }
    if (kind === 'contact') {
      if (!Object.keys(fields).length) return { error: 'Fill in at least one field.' };
      return { meta: {}, secret: JSON.stringify(fields) };
    }
    const number = kinds.digits(fields.number);
    if (!/^\d{12,19}$/.test(number) || !kinds.luhn(number)) return { error: 'Enter a valid card number.' };
    const month = Number(fields.expMonth);
    if (!Number.isInteger(month) || month < 1 || month > 12) return { error: 'Enter the expiry month, 1 to 12.' };
    let year = Number(fields.expYear);
    if (/^\d{2}$/.test(String(fields.expYear))) year += 2000;
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return { error: 'Enter the expiry year.' };
    if (fields.cvc && !/^\d{3,4}$/.test(fields.cvc)) return { error: 'The security code is 3 or 4 digits.' };
    const card = { ...fields, number, expMonth: String(month).padStart(2, '0'), expYear: String(year) };
    return {
      meta: { brand: kinds.cardBrand(number), last4: number.slice(-4), exp: `${card.expMonth}/${card.expYear.slice(-2)}` },
      secret: JSON.stringify(card),
    };
  }

  function save(input, app) {
    const { id, name } = input || {};
    const replacing = id !== undefined;
    if (replacing && (typeof id !== 'string' || !ID.test(id))) return { error: MISSING };
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) {
      return { error: 'Enter a name of up to 80 characters on one line.' };
    }
    const kind = input?.kind;
    if (kind !== undefined && (app || !KINDS.has(kind))) return { error: 'Unknown kind of vault item.' };
    const folder = replacing ? path.join(dir, id) : null;
    const old = replacing ? () => { try { return safeStorage.decryptString(Buffer.from(read(folder).sealed, 'base64')); } catch { return null; } } : null;

    let meta;
    let access;
    let secret = input.secret;
    if (kind) {
      const prepared = prepare(kind, input, id, FIELDED.has(kind) ? old : null);
      if (prepared.error) return prepared;
      ({ meta, secret } = prepared);
      access = accessOf(input.access);
      if (!access) return { error: 'Choose who can use this item.' };
    }
    // A replace may leave the value as it was and change only the rest.
    const keep = replacing && !FIELDED.has(kind) && (secret === undefined || secret === '');
    if (!keep && (typeof secret !== 'string' || !secret.length || Buffer.byteLength(secret, 'utf8') > 16384)) {
      return { error: kind === 'login' ? 'Enter the password.' : 'Enter a credential value of up to 16 KiB.' };
    }
    if (!available()) return { error: LOCKED };

    const entry = { id: id ?? randomUUID(), name: label, ...(app && { app }), ...(kind && { kind, meta, access }) };
    const target = folder || path.join(dir, entry.id);
    let temporary;
    try {
      let sealed;
      if (replacing) {
        checkDir(dir);
        checkDir(target);
        const was = read(target);
        if (was.app !== app) return { error: 'Manage this credential from Marketplace.' };
        if (was.kind !== kind) return { error: 'An item keeps its kind. Add a new one instead.' };
        if (keep) sealed = was.sealed;
      } else {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        checkDir(dir);
        temporary = fs.mkdtempSync(path.join(dir, '.new-'));
      }
      sealed ||= seal(secret);
      write(temporary || target, recordOf({ name: label, sealed, app, kind, meta, access }));
      if (temporary) fs.renameSync(temporary, target);
      unsealed = null;
      return { entry };
    } catch (err) {
      return { error: replacing && err.code === 'ENOENT' ? MISSING : 'Could not save the credential.' };
    } finally {
      if (temporary) {
        try { fs.rmSync(temporary, { recursive: true, force: true }); } catch {}
      }
    }
  }

  function remove(id) {
    if (typeof id !== 'string' || !ID.test(id)) return { error: MISSING };
    const deleted = path.join(dir, `.deleted-${randomUUID()}`);
    try {
      checkDir(dir);
      fs.renameSync(path.join(dir, id), deleted);
    } catch (err) {
      return { error: err.code === 'ENOENT' ? MISSING : 'Could not delete the credential.' };
    }
    try { fs.rmSync(deleted, { recursive: true, force: true }); } catch {}
    unsealed = null;
    return { ok: true };
  }

  // Integration code can resolve one saved value when needed. No IPC calls this.
  function readSecret(id, app) {
    if (typeof id !== 'string' || !ID.test(id)) return { error: MISSING };
    if (!available()) return { error: LOCKED };
    try {
      checkDir(dir);
      const { sealed, app: owner } = read(path.join(dir, id));
      if (owner !== app) return { error: MISSING };
      return { secret: safeStorage.decryptString(Buffer.from(sealed, 'base64')) };
    } catch (err) {
      return { error: err.code === 'ENOENT' ? MISSING : 'Could not unlock the credential.' };
    }
  }

  // Every agent-usable item with its value, opened once and kept until the
  // vault changes. Main alone holds it: the environments it builds and the
  // redactor that keeps the values out of everything Conn shows or writes.
  function items() {
    if (unsealed) return unsealed;
    if (!available()) return [];
    const opened = [];
    for (const entry of list().entries || []) {
      if (!entry.kind || entry.unreadable) continue;
      try {
        const { sealed } = read(path.join(dir, entry.id));
        opened.push({ ...entry, value: safeStorage.decryptString(Buffer.from(sealed, 'base64')) });
      } catch {}
    }
    unsealed = opened;
    return opened;
  }

  // The variables a session for this teammate (or for the person, when there
  // is none) is started with, and the names it may be told about.
  function envFor(mate) {
    const env = {};
    const names = [];
    let total = 0;
    for (const item of items()) {
      if (item.kind !== 'secret' || !reaches(item.access, mate)) continue;
      total += Buffer.byteLength(item.value, 'utf8');
      if (total > ENV_TOTAL) break;
      env[item.meta.env] = item.value;
      names.push({ env: item.meta.env, name: item.name });
    }
    return { env, names };
  }

  // What the redactor hides: every secret value long enough not to match by
  // chance. A login's password and a card's number; never contact details,
  // which are the person's own name and address in ordinary text.
  function values() {
    const out = [];
    for (const item of items()) {
      if (item.kind === 'secret' || item.kind === 'login') out.push({ name: item.name, value: item.value });
      if (item.kind === 'card') {
        try { out.push({ name: item.name, value: JSON.parse(item.value).number }); } catch {}
      }
    }
    return out.filter(({ value }) => typeof value === 'string' && value.length >= 8);
  }

  // The items a chat may fill into a page, without their values.
  function fillable(mate) {
    return items().filter((item) => kinds.FILL_FIELDS[item.kind] && reaches(item.access, mate))
      .map(({ value, ...entry }) => entry);
  }

  /* The logins saved for a page's site (or every item of another kind), with
     whether this chat may use each. For main, which offers the person's own
     item to them on the card before asking for a new one. */
  function saved(kind, page, mate) {
    return items().filter((item) => item.kind === kind && (kind !== 'login' || kinds.sameSite(item.meta.site, page)))
      .map(({ value, ...entry }) => ({ ...entry, allowed: reaches(entry.access, mate) }));
  }

  // Lets one more teammate use an item, changing nothing else about it.
  function share(id, mate) {
    const item = items().find((i) => i.id === id);
    if (!item) return { error: MISSING };
    if (reaches(item.access, mate)) return { entry: { id } };
    const folder = path.join(dir, id);
    try {
      const was = read(folder);
      write(folder, { ...was, access: mate ? [...new Set([...item.access, mate])] : 'all' });
      unsealed = null;
      return { entry: { id } };
    } catch {
      return { error: 'Could not share the item.' };
    }
  }

  // One field of an item, for vault_fill in main. Null when the chat may not
  // use the item or it has no such field.
  function field(id, name, mate) {
    const item = items().find((i) => i.id === id && reaches(i.access, mate));
    if (!item || !kinds.FILL_FIELDS[item.kind]?.includes(name)) return null;
    if (item.kind === 'login') return name === 'password' ? item.value : item.meta.username || null;
    let fields;
    try { fields = JSON.parse(item.value); } catch { return null; }
    if (name === 'expiry') return `${fields.expMonth}/${String(fields.expYear).slice(-2)}`;
    return fields[name] || null;
  }

  return { list, save, remove, readSecret, envFor, values, fillable, field, saved, share, sealDetails, available };
}

function localRenderer(event, contents, rendererUrl) {
  const frame = event.senderFrame;
  return !!contents && !contents.isDestroyed() && event.sender === contents
    && !!frame && frame === contents.mainFrame && frame.url === rendererUrl;
}

function registerVaultIpc(ipcMain, vault, getContents, rendererUrl) {
  const handle = (name, action) => ipcMain.handle(`vault:${name}`, (event, input) => {
    if (!localRenderer(event, getContents(), rendererUrl)) {
      return { error: 'The vault is only available in Conn Settings.' };
    }
    return action(input);
  });
  handle('list', vault.list);
  handle('save', vault.save);
  handle('remove', vault.remove);
}

module.exports = { createVault, registerVaultIpc, localRenderer, reaches };
