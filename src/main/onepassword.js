'use strict';
/* 1Password (docs/plans/vault/plan.md, phase 6), through its CLI, `op`:
   either the 1Password app on this computer (its CLI integration) or a
   service account token, which is kept in Conn's vault. Its logins join the
   ones vault_fill can use, and every use is approved by the person: the
   password goes from `op` into the page, never through the agent. */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const shellEnv = require('./shell-env');
const { siteOf } = require('../shared/vault-kinds');
const { reaches } = require('./vault');

const APP = '1password';
const LIST_TTL = 60 * 1000;

function createOnePassword({ file, vault, run }) {
  let listed = null;

  function config() {
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      return c && (c.mode === 'desktop' || c.mode === 'service') ? c : null;
    } catch {
      return null;
    }
  }

  function save(c) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(c), { mode: 0o600 });
    listed = null;
  }

  // Runs op with the service account's token in its environment when that is
  // how it is connected, never on its command line.
  function op(args, c = config(), token) {
    const env = { ...shellEnv.env() };
    delete env.OP_SERVICE_ACCOUNT_TOKEN;
    if (c?.mode === 'service') {
      const secret = token ?? vault.readSecret(c.credential, APP).secret;
      if (!secret) return Promise.reject(new Error('The 1Password service account token is missing. Connect 1Password again.'));
      env.OP_SERVICE_ACCOUNT_TOKEN = secret;
    }
    return run(args, env);
  }

  async function cli() {
    try { await run(['--version'], shellEnv.env()); return true; } catch { return false; }
  }

  async function status() {
    await shellEnv.ready();
    const c = config();
    return { cli: await cli(), connected: !!c, ...(c && { mode: c.mode, access: c.access }) };
  }

  async function connect({ mode, access, token } = {}) {
    if (mode !== 'desktop' && mode !== 'service') return { error: 'Choose how to connect.' };
    const allowed = access === 'all' || (Array.isArray(access) && access.every((id) => typeof id === 'string')) ? access : null;
    if (!allowed) return { error: 'Choose who can use 1Password.' };
    await shellEnv.ready();
    if (!(await cli())) return { error: 'Conn can’t find the 1Password CLI, op. Install it, then try again.' };
    const was = config();
    const keepToken = mode === 'service' && !token && was?.mode === 'service';
    if (mode === 'service' && !token && !keepToken) return { error: 'Paste the service account token.' };
    const trial = { mode, ...(keepToken && { credential: was.credential }) };
    try {
      await op(['vault', 'list', '--format', 'json'], trial, token || undefined);
    } catch (err) {
      return { error: `1Password didn’t answer: ${String(err.message || err).split('\n')[0]}` };
    }
    let credential = keepToken ? was.credential : undefined;
    if (mode === 'service' && token) {
      const saved = vault.save({ ...(was?.credential && was.mode === 'service' && { id: was.credential }), name: '1Password service account', secret: token }, APP);
      if (saved.error) return saved;
      credential = saved.entry.id;
    } else if (was?.credential && mode !== 'service') {
      vault.remove(was.credential);
    }
    save({ mode, access: allowed, ...(credential && { credential }) });
    return { ok: true };
  }

  function disconnect() {
    const c = config();
    if (c?.credential) vault.remove(c.credential);
    try { fs.unlinkSync(file); } catch {}
    listed = null;
    return { ok: true };
  }

  // Its logins this chat may use, as vault items without values. Empty when
  // 1Password is not connected, not shared with this chat, or not answering.
  async function items(mate) {
    const c = config();
    if (!c || !reaches(c.access, mate)) return [];
    if (!listed || Date.now() - listed.at > LIST_TTL) {
      try {
        const out = JSON.parse(await op(['item', 'list', '--categories', 'Login', '--format', 'json']));
        listed = { at: Date.now(), items: Array.isArray(out) ? out : [] };
      } catch {
        return [];
      }
    }
    return listed.items.map((item) => {
      const url = (item.urls || []).find((u) => u.primary)?.href || item.urls?.[0]?.href;
      const site = siteOf(url);
      return site ? {
        id: `op:${item.id}`, name: `${item.title} (1Password)`, kind: 'login', source: '1password',
        meta: { site }, access: c.access,
      } : null;
    }).filter(Boolean);
  }

  // The username and password of one item, for vault_fill after the person
  // approved it. Read fresh each time.
  async function fields(id, mate) {
    const c = config();
    if (!c || !reaches(c.access, mate)) return null;
    const raw = String(id).replace(/^op:/, '');
    if (!/^[a-z0-9]{10,40}$/i.test(raw)) return null;
    const item = JSON.parse(await op(['item', 'get', raw, '--format', 'json', '--reveal']));
    const pick = (purpose) => (item.fields || []).find((f) => f.purpose === purpose)?.value || null;
    return { username: pick('USERNAME'), password: pick('PASSWORD') };
  }

  // Whether this chat may use 1Password at all, without asking op.
  const sharedWith = (mate) => { const c = config(); return !!c && reaches(c.access, mate); };

  return { status, connect, disconnect, items, fields, sharedWith };
}

// The real `op`, with a timeout long enough for the app to ask the person.
function runOp(args, env) {
  return new Promise((resolve, reject) => {
    execFile('op', args, { env, timeout: 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || '').trim()));
      else resolve(stdout);
    });
  });
}

module.exports = { createOnePassword, runOp };
