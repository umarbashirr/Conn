'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const LOCKED = 'Secure storage is unavailable. Unlock or enable your system keyring and reopen Conn.';
const MISSING = 'This credential no longer exists.';
// What a vault item is for. One without a kind is a plain credential that only
// Conn's own apps read; a secret is given to agents as an environment variable.
const KINDS = new Set(['secret']);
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
          const { name, app, kind, meta, access } = read(path.join(dir, id));
          entries.push({ id, name, ...(app && { app }), ...(kind && { kind, meta, access: access ?? 'all' }) });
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

  function save(input, app) {
    const { id, name, secret } = input || {};
    const replacing = id !== undefined;
    if (replacing && (typeof id !== 'string' || !ID.test(id))) return { error: MISSING };
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) {
      return { error: 'Enter a name of up to 80 characters on one line.' };
    }
    // A replace may leave the value as it was and change only the rest.
    const keep = replacing && (secret === undefined || secret === '');
    if (!keep && (typeof secret !== 'string' || !secret.length || Buffer.byteLength(secret, 'utf8') > 16384)) {
      return { error: 'Enter a credential value of up to 16 KiB.' };
    }
    const kind = input?.kind;
    if (kind !== undefined && (app || !KINDS.has(kind))) return { error: 'Unknown kind of vault item.' };
    let meta;
    let access;
    if (kind === 'secret') {
      const env = typeof input.meta?.env === 'string' ? input.meta.env.trim() : '';
      if (!ENV_NAME.test(env)) return { error: 'Name the variable with letters, digits and underscores, not starting with a digit.' };
      if (RESERVED.test(env)) return { error: `${env} is one Conn or the agent needs. Choose another name.` };
      if (!keep && secret.includes('\0')) return { error: 'An environment variable cannot hold a NUL character.' };
      const clash = list().entries?.find((e) => e.kind === 'secret' && e.meta?.env === env && e.id !== id);
      if (clash) return { error: `“${clash.name}” already sets ${env}.` };
      meta = { env };
      access = accessOf(input.access);
      if (!access) return { error: 'Choose who can use this item.' };
    }
    if (!available()) return { error: LOCKED };

    const entry = { id: id ?? randomUUID(), name: label, ...(app && { app }), ...(kind && { kind, meta, access }) };
    const folder = path.join(dir, entry.id);
    let temporary;
    try {
      let sealed;
      if (replacing) {
        checkDir(dir);
        checkDir(folder);
        const was = read(folder);
        if (was.app !== app) return { error: 'Manage this credential from Marketplace.' };
        if (was.kind !== kind) return { error: 'An item keeps its kind. Add a new one instead.' };
        if (keep) sealed = was.sealed;
      } else {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        checkDir(dir);
        temporary = fs.mkdtempSync(path.join(dir, '.new-'));
      }
      sealed ||= safeStorage.encryptString(secret).toString('base64');
      write(temporary || folder, { name: label, sealed, ...(app && { app }), ...(kind && { kind, meta, access }) });
      if (temporary) fs.renameSync(temporary, folder);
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
      if (!entry.kind) continue;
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

  // What the redactor hides: every value long enough not to match by chance.
  function values() {
    return items().filter((item) => item.value.length >= 8).map(({ name, value }) => ({ name, value }));
  }

  return { list, save, remove, readSecret, envFor, values };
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
