'use strict';
/* Carrying on after a plan's usage limit resets. A chat whose turn the limit
   ended can wait for the reset; main keeps the waits, because they have to
   outlive the window, and hands each one to the window when it is due, since
   the window owns the chats.

   The waits are one file every Conn process shares. A wait belongs to the
   process whose window holds the chat. When that process is gone (Conn was
   closed and opened again) the first one to look takes it over, under a lock
   so two windows never carry the same chat on twice.

   It looks every few seconds rather than sleeping until the reset, as the
   routines do: a long timer drifts across sleep, and a wait that came due
   while the computer slept is taken up when it wakes. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { alive, takeLock, releaseLock } = require('./file-lock');

const FILE_NAME = 'limit-resume.json';
const LOCK_NAME = 'limit-resume.lock';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const TICK_MS = 15 * 1000;
// Past the reset the provider named, whose clock is not this computer's.
const GRACE_MS = MINUTE;
// Between two chats on one plan, so a fresh limit is not spent all at once.
const GAP_MS = 30 * 1000;
// A chat nobody could carry on for this long is not picked up unannounced.
const STALE_MS = 24 * HOUR;
// A wait this late whose owner still seems to run: its process id was given to
// some other program after a restart.
const ORPHAN_MS = 15 * MINUTE;
const TRIES = 3;

const text = (v, max = 400) => (typeof v === 'string' && v ? v.slice(0, max) : null);

function createLimitResume({ dir, start, emit = () => {}, notify = () => {}, now = Date.now, pid = process.pid, isAlive = alive, log = () => {} }) {
  const file = path.join(dir, FILE_NAME);
  const lock = path.join(dir, LOCK_NAME);
  const starting = new Map(); // wait id -> provider
  const lastStart = new Map(); // provider -> when
  const tries = new Map(); // wait id -> failed handovers
  let timer = null;
  let shown = '';

  function read() {
    try {
      const rows = JSON.parse(fs.readFileSync(file, 'utf8')).waiting;
      return Array.isArray(rows) ? rows.filter((r) => r && typeof r.id === 'string' && typeof r.chat === 'string' && Number.isFinite(r.at)) : [];
    } catch {
      return [];
    }
  }

  // Changes the file under the lock. Another process holds it for one write
  // at most, so a few short waits are enough. Answers whether it was written.
  function change(fn) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    let held = false;
    for (let i = 0; i < 40 && !held; i++) {
      held = takeLock(lock, { pid }, isAlive);
      if (!held) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    if (!held) return false;
    try {
      const tmp = `${file}.${pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ waiting: fn(read()) }, null, 1), { mode: 0o600 });
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      log(`[conn] limits: could not save (${e.message})`);
      return false;
    } finally {
      releaseLock(lock, pid);
      publish();
    }
  }

  const ours = (r) => r.pid === pid || !isAlive(r.pid) || now() - r.at > GRACE_MS + ORPHAN_MS;
  // A chat's key means something only in the window that made it, so another
  // process's wait is known by its session alone.
  const keyOf = (r) => (r.pid === pid ? r.chat : '');
  const list = () => read().filter(ours).map((r) => ({ id: r.id, chat: keyOf(r), session: r.session, provider: r.provider, at: r.at }));
  function publish() {
    const rows = list();
    const key = JSON.stringify(rows);
    if (key === shown) return;
    shown = key;
    emit(rows);
  }

  const same = (r, { chat, session }) => (!!chat && keyOf(r) === chat) || (!!session && r.session === session);

  /* A chat starts waiting for `at`. Every other chat waiting on that plan
     waits at least as long: the limit it was counting to has moved. A weekly
     limit is often one model's own, so only a near reset moves the others. */
  function arm(row) {
    const at = Number(row?.at);
    if (typeof row?.chat !== 'string' || !row.chat || !Number.isFinite(at)) return { error: 'nothing to wait for' };
    if (at <= now()) return { error: 'that limit has already reset' };
    const wait = {
      id: `lr_${crypto.randomBytes(6).toString('hex')}`,
      pid,
      chat: row.chat,
      session: text(row.session),
      provider: text(row.provider) || 'claude',
      project: text(row.project, 4096),
      teammate: text(row.teammate),
      title: text(row.title),
      mode: text(row.mode),
      model: text(row.model),
      effort: text(row.effort),
      at,
    };
    const near = at - now() <= 6 * HOUR;
    const ok = change((rows) => [
      ...rows.filter((r) => !same(r, wait)).map((r) => (near && r.provider === wait.provider && r.at < at ? { ...r, at } : r)),
      wait,
    ]);
    return ok ? { ok: true, at } : { error: 'Conn could not save that' };
  }

  // Takes a chat's wait away: the person cancelled it, wrote in the chat, or
  // deleted it. Read first, since this is asked on every message sent.
  function drop(which) {
    if (!read().some((r) => same(r, which))) return false;
    return change((rows) => rows.filter((r) => !same(r, which)));
  }

  async function carryOn(wait) {
    if (starting.has(wait.id)) return { ok: true };
    starting.set(wait.id, wait.provider);
    lastStart.set(wait.provider, now());
    let res;
    try {
      res = await start(wait);
    } catch (e) {
      res = { error: e.message };
    } finally {
      starting.delete(wait.id);
    }
    if (res?.ok) {
      tries.delete(wait.id);
      change((rows) => rows.filter((r) => r.id !== wait.id));
      return { ok: true };
    }
    const failed = (tries.get(wait.id) || 0) + 1;
    tries.set(wait.id, failed);
    log(`[conn] limits: could not carry on (${res?.error})`);
    if (failed >= TRIES) {
      tries.delete(wait.id);
      change((rows) => rows.filter((r) => r.id !== wait.id));
      notify(wait, `Could not carry on after the limit reset: ${res?.error || 'the window did not take it'}`);
    }
    return { error: res?.error || 'the window did not take it' };
  }

  // Makes a wait this process's own, or answers null when another has it.
  function claim(id) {
    let got = null;
    change((rows) => rows.map((r) => {
      if (r.id !== id || !ours(r)) return r;
      got = { ...r, pid, chat: keyOf(r) };
      return got;
    }));
    return got;
  }

  function tick() {
    publish();
    const at = now();
    const rows = read().filter(ours);
    const stale = new Set(rows.filter((r) => at - r.at > STALE_MS).map((r) => r.id));
    if (stale.size) change((all) => all.filter((r) => !stale.has(r.id)));
    const due = rows
      .filter((r) => !stale.has(r.id) && r.at + GRACE_MS <= at)
      .sort((a, b) => a.at - b.at);
    const taken = new Set(starting.values());
    for (const r of due) {
      if (taken.has(r.provider) || at - (lastStart.get(r.provider) ?? -GAP_MS) < GAP_MS) continue;
      taken.add(r.provider);
      const mine = claim(r.id);
      if (mine) carryOn(mine);
    }
  }

  return {
    arm,
    drop,
    list,
    tick,
    // The person will not wait for the reset.
    async now(which) {
      const row = read().find((r) => ours(r) && same(r, which));
      const mine = row && claim(row.id);
      return mine ? carryOn(mine) : { error: 'that chat is not waiting any more' };
    },
    // The setting went off: nothing starts by itself any more.
    clear: () => { if (read().some(ours)) change((rows) => rows.filter((r) => !ours(r))); },
    // The window reloaded: its chats have new keys, their sessions do not.
    reloaded: () => { if (read().some((r) => r.pid === pid && r.chat)) change((rows) => rows.map((r) => (r.pid === pid ? { ...r, chat: '' } : r))); },
    begin() {
      timer ||= setInterval(tick, TICK_MS);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; },
  };
}

module.exports = { createLimitResume, FILE_NAME, LOCK_NAME, GRACE_MS, GAP_MS, STALE_MS };
