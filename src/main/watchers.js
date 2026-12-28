'use strict';
/* Watchers (docs/plans/teammates/specs/14-watchers.md): Conn reads a source
   on a timer, at no model usage, and wakes the watcher's teammate when it
   changes.

   What a source is and what it does to a watcher's state is
   shared/watcher.js; this file reads the sources (KINDS below, one entry
   per kind), keeps the two files and hands a wake to the window through the
   same `start(run)` relay routines use. Nothing here talks to the network
   except the url and feed kinds, which fetch the address the person typed.

   One process checks on the timer: the one holding routines.lock, asked
   through `owns`. This module never takes the lock, so the scheduler and
   the watchers always live in the same process. Check now may run in any
   window; the state file is read again after the source is read, so a
   change another process already woke the teammate for is not woken twice.

   A webhook is not read on the timer. Other services send to it, main/hooks.js
   hands each event to `receive`, and what waits for a wake is kept in the
   watcher's state, so an event that was accepted outlives a restart.

   Both files are kept as routines.js keeps its own: reads never throw, a
   corrupt file is set aside before the first save, writes go to a temporary
   file that is renamed, and a save reads the file first and merges by id. */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const W = require('../shared/watcher');
const safeGit = require('./safe-git');
const R = require('../shared/routine');
const { alive } = require('./file-lock');

const TICK_MS = 30 * 1000;
const FOLDER_MAX = 5000;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const FETCH_MS = 15 * 1000;
const FETCH_MAX = 2 * 1024 * 1024;
const TEXT_KEPT = 50 * 1024;
const FEED_KEPT = 500;
const SHOWN = 5;

const newId = () => `wt_${crypto.randomBytes(6).toString('hex')}`;
const newWakeId = () => `wr_${crypto.randomBytes(5).toString('hex')}`;
const same = (a, b) => {
  const digest = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
};
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ----------------------------------------------------------------- files

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { data: null, corrupt: false }; }
  try { return { data: JSON.parse(text), corrupt: false }; } catch { return { data: null, corrupt: true }; }
}

function writeAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

function setAside(file) {
  try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
}

function readWatchers(file) {
  const { data, corrupt } = readJson(file);
  const list = Array.isArray(data?.watchers) ? data.watchers : [];
  const out = list.filter((w) => w && typeof w.id === 'string' && W.ID.test(w.id)).map((w) => (w.deleted
    ? { id: w.id, deleted: true, updated: Number(w.updated) || 0 }
    : W.normalize(w)));
  return { list: out, corrupt };
}

function readStates(file) {
  const { data, corrupt } = readJson(file);
  const list = Array.isArray(data?.states) ? data.states : [];
  return { list: list.map(W.normalizeState).filter((s) => W.ID.test(s.id)), corrupt };
}

// ----------------------------------------------------------------- kinds

const expand = (p, home) => (p === '~' || p.startsWith('~/') ? path.join(home, p.slice(1)) : p);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const some = (list) => list.slice(0, SHOWN).join(', ') + (list.length > SHOWN ? ` and ${list.length - SHOWN} more` : '');
const size = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

async function hashFile(file) {
  return sha(await fsp.readFile(file));
}

/* Every file under `root`, as rel -> [size, mtimeMs, hash]. A file whose
   size and mtime match the last check keeps its hash, so a pass over a
   quiet folder is stat calls only; a touch that leaves the content as it
   was is read again and gives the same hash. */
async function walk(root, prev) {
  const files = {};
  let count = 0;
  const dirs = [''];
  while (dirs.length) {
    const rel = dirs.pop();
    const entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true });
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) dirs.push(r);
        continue;
      }
      if (!e.isFile()) continue;
      count += 1;
      if (count > FOLDER_MAX) throw new Error(`the folder has more than ${FOLDER_MAX} files. Watch a smaller folder.`);
      files[r] = null;
    }
  }
  await Promise.all(Object.keys(files).map(async (r) => {
    const full = path.join(root, r);
    const st = await fsp.stat(full);
    const had = prev?.[r];
    const hash = had && had[0] === st.size && had[1] === st.mtimeMs ? had[2] : await hashFile(full);
    files[r] = [st.size, st.mtimeMs, hash];
  }));
  return files;
}

async function folderPrint(source, prev, { home }) {
  const root = expand(source.path, home);
  let st;
  try { st = await fsp.stat(root); } catch { throw new Error('the folder is not there.'); }
  if (!st.isDirectory()) throw new Error('that path is a file, not a folder. Watch it as a file.');
  const before = prev?.detail?.files || null;
  const files = await walk(root, before);
  const names = Object.keys(files).sort();
  const print = sha(names.map((n) => `${n}\0${files[n][2]}`).join('\n'));
  const lines = [];
  if (before) {
    const added = names.filter((n) => !before[n]);
    const changed = names.filter((n) => before[n] && before[n][2] !== files[n][2]);
    const removed = Object.keys(before).filter((n) => !files[n]).sort();
    if (added.length) lines.push(`${plural(added.length, 'file')} added: ${some(added)}`);
    if (changed.length) lines.push(`${plural(changed.length, 'file')} changed: ${some(changed)}`);
    if (removed.length) lines.push(`${plural(removed.length, 'file')} removed: ${some(removed)}`);
  }
  return { print, summary: lines.join('\n'), detail: { files } };
}

async function filePrint(source, prev, { home }) {
  const file = expand(source.path, home);
  let buf;
  try {
    buf = await fsp.readFile(file);
  } catch (e) {
    if (e.code === 'ENOENT') {
      return { print: 'missing', summary: `${path.basename(file)} was deleted.`, detail: { size: null } };
    }
    if (e.code === 'EISDIR') throw new Error('that path is a folder. Watch it as a folder.');
    throw new Error(`the file could not be read (${e.code || e.message}).`);
  }
  const was = prev?.detail?.size;
  const name = path.basename(file);
  const summary = was === null || prev?.print === 'missing' ? `${name} was created (${size(buf.length)}).`
    : `${name} changed (${size(was ?? 0)} to ${size(buf.length)}).`;
  return { print: sha(buf), summary, detail: { size: buf.length } };
}

async function git(cwd, args) {
  const res = await safeGit.read(args, { cwd, timeout: 10 * 1000 });
  if (res.code !== 0) throw new Error(res.stderr.trim() || 'git failed');
  return res.stdout.trim();
}

/* The commit a ref names. Conn never fetches: a remote branch moves only
   when something else fetches it. */
async function gitPrint(source, prev, { home }) {
  const cwd = expand(source.path, home);
  let sha1;
  try {
    sha1 = await git(cwd, ['rev-parse', '--verify', '--quiet', `${source.ref}^{commit}`]);
  } catch {
    try { await fsp.stat(cwd); } catch { throw new Error('the folder is not there.'); }
    throw new Error(`${source.ref} is not a branch, tag or commit in that repository.`);
  }
  let summary = `${source.ref} is now at ${sha1.slice(0, 7)}.`;
  if (prev?.print && prev.print !== sha1) {
    const log = await git(cwd, ['log', '--oneline', '--no-decorate', '-n', '10', `${prev.print}..${sha1}`]).catch(() => '');
    if (log) summary = `New commits on ${source.ref}:\n${log}`;
  }
  return { print: sha1, summary, detail: null };
}

async function fetchText(url) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_MS), headers: { 'user-agent': 'Conn watcher', accept: '*/*' } });
  if (!res.ok) throw new Error(`the address answered ${res.status}.`);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (got > FETCH_MAX) { reader.cancel().catch(() => {}); throw new Error('the page is over 2 MB.'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const fold = (s) => decode(s).replace(/\s+/g, ' ').trim();

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'noscript', 'template', 'svg']);

function matches(el, part) {
  if (part.tag && el.tag !== part.tag) return false;
  if (part.id && el.id !== part.id) return false;
  return part.classes.every((c) => el.classes.includes(c));
}

// Whether the element at the end of `stack` ends a chain the selector names.
function selected(stack, parts) {
  if (!matches(stack[stack.length - 1], parts[parts.length - 1])) return false;
  let i = parts.length - 2;
  for (let j = stack.length - 2; j >= 0 && i >= 0; j -= 1) if (matches(stack[j], parts[i])) i -= 1;
  return i < 0;
}

/* The page's text, one line per run of text, without a DOM: a tag scanner
   that keeps the stack of open elements, so a selector can say which runs
   count. Scripts, styles and comments never count. */
function pageLines(html, selector) {
  const parts = selector ? W.parseSelector(selector) : null;
  const lines = [];
  const stack = [];
  let inside = 0; // how many open elements on the stack the selector picked
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!doctype[^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let at = 0;
  let m;
  const text = (s) => {
    if (parts && !inside) return;
    const t = fold(s);
    if (t) lines.push(t);
  };
  while ((m = tag.exec(html))) {
    text(html.slice(at, m.index));
    at = tag.lastIndex;
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    if (m[1]) {
      const i = stack.map((e) => e.tag).lastIndexOf(name);
      if (i >= 0) for (const e of stack.splice(i)) if (e.picked) inside -= 1;
      continue;
    }
    if (RAW.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'i');
      const rest = html.slice(at).search(close);
      if (rest < 0) { at = html.length; break; }
      tag.lastIndex = at + rest;
      at = tag.lastIndex;
      continue;
    }
    if (VOID.has(name) || m[3].trim().endsWith('/')) continue;
    const id = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]);
    const cls = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]);
    const el = { tag: name, id: id ? id[1] ?? id[2] ?? id[3] : null, classes: cls ? (cls[1] ?? cls[2] ?? cls[3]).split(/\s+/).filter(Boolean) : [] };
    stack.push(el);
    if (parts && selected(stack, parts)) { el.picked = true; inside += 1; }
  }
  text(html.slice(at));
  return lines;
}

async function urlPrint(source, prev) {
  const html = await fetchText(source.url);
  const lines = pageLines(html, source.selector);
  if (source.selector && !lines.length) throw new Error(`nothing on the page matches ${source.selector}.`);
  const all = lines.join('\n');
  const before = prev?.detail?.lines || null;
  let summary = '';
  if (before) {
    const had = new Set(before);
    const now = new Set(lines);
    const added = lines.filter((l) => !had.has(l));
    const gone = before.filter((l) => !now.has(l)).length;
    summary = [
      added.length ? `New on the page:\n${added.slice(0, SHOWN).map((l) => `- ${l.slice(0, 200)}`).join('\n')}${added.length > SHOWN ? `\n(and ${added.length - SHOWN} more lines)` : ''}` : '',
      gone ? `${plural(gone, 'line')} went.` : '',
    ].filter(Boolean).join('\n') || 'The page changed.';
  }
  // What is kept to say the next change; the print covers the whole page.
  const kept = [];
  let n = 0;
  for (const l of lines) { n += l.length + 1; if (n > TEXT_KEPT) break; kept.push(l); }
  return { print: sha(all), summary, detail: { lines: kept } };
}

const field = (block, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? fold(m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')) : '';
};

// The items of an RSS or Atom feed, as { id, title, link }.
function feedItems(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)) {
    const b = m[0];
    const href = /<link[^>]*\shref\s*=\s*"([^"]*)"/i.exec(b)?.[1] || '';
    const link = field(b, 'link') || decode(href);
    const title = field(b, 'title');
    const id = field(b, 'guid') || field(b, 'id') || link || title;
    if (id) out.push({ id, title: title || link || id, link });
  }
  return out;
}

async function feedPrint(source, prev) {
  const xml = await fetchText(source.url);
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('that address is not an RSS or Atom feed.');
  const items = feedItems(xml);
  const ids = items.map((i) => i.id);
  const before = prev?.detail?.ids ? new Set(prev.detail.ids) : null;
  let summary = '';
  if (before) {
    const fresh = items.filter((i) => !before.has(i.id));
    summary = fresh.length
      ? `${plural(fresh.length, 'new item')}:\n${fresh.slice(0, SHOWN).map((i) => `- ${i.title}${i.link && i.link !== i.title ? ` (${i.link})` : ''}`).join('\n')}${fresh.length > SHOWN ? `\n(and ${fresh.length - SHOWN} more)` : ''}`
      : 'Items were taken out of the feed.';
  }
  return { print: sha([...ids].sort().join('\n')), summary, detail: { ids: ids.slice(0, FEED_KEPT) } };
}

/* One entry per kind: how to read it. How often each may be read is
   shared/watcher.js's KINDS. */
const KINDS = {
  folder: { fingerprint: folderPrint },
  file: { fingerprint: filePrint },
  git: { fingerprint: gitPrint },
  url: { fingerprint: urlPrint },
  feed: { fingerprint: feedPrint },
};

// ------------------------------------------------------------ the module

function createWatchers({
  teammates,
  file,
  stateFile,
  owns = () => true,
  start = async () => ({ error: 'no window' }),
  emit = () => {},
  now = Date.now,
  kinds = KINDS,
  home = os.homedir(),
  // The agent session a chat runs, saved as a kept chat's session.
  sessionOf = () => null,
  isAlive = alive,
  // What opens the way in for webhooks (hooks.js), if anything does.
  hooks = null,
} = {}) {
  let { list: watchers, corrupt: watchersCorrupt } = readWatchers(file);
  let { list: states, corrupt: statesCorrupt } = readStates(stateFile);
  const checking = new Set();
  const chatWake = new Map(); // chat -> the wake id whose turn runs in it
  let timer = null;

  const live = () => watchers.filter((w) => !w.deleted);
  const byId = (id) => live().find((w) => w.id === id) || null;
  const stateOf = (id) => states.find((s) => s.id === id) || null;

  function reload() {
    watchers = W.merge(readWatchers(file).list, watchers, now());
    states = W.mergeStates(readStates(stateFile).list, states).filter(current);
  }

  const isHook = (w) => !!W.KINDS[w.source.kind]?.push;
  const waitingIn = (s) => W.normalizeEvents(s?.detail).filter((e) => e.waiting);

  function mutate(fn) {
    reload();
    const out = fn();
    if (watchersCorrupt) { setAside(file); watchersCorrupt = false; }
    watchers = W.merge(readWatchers(file).list, watchers, now());
    writeAtomic(file, { watchers });
    hooks?.sync();
    emit('changed', {});
    return out;
  }

  /* A state counts only for a live watcher, and only from the watcher's
     `since`: a new source or a watcher turned back on starts again from a
     baseline, in every window, whatever copy of the state it still has. */
  function current(s) {
    const w = byId(s.id);
    return !!w && s.checked >= (w.since || 0);
  }

  // The state file with `next` put in; what other windows wrote is read in first.
  function putStates(next) {
    if (!next.length) return;
    if (statesCorrupt) { setAside(stateFile); statesCorrupt = false; }
    const ids = new Set(next.map((s) => s.id));
    states = [...W.mergeStates(readStates(stateFile).list, states).filter((s) => !ids.has(s.id) && current(s)), ...next];
    writeAtomic(stateFile, { states });
  }

  // ------------------------------------------------------------ checking

  /* A set of watchers, once: read every source at the same time, step each
     state (shared/watcher.js), save them in one write, then hand a wake to
     the window for each that changed. The state file is read again after
     the sources are, so a change another window already woke the teammate
     for compares equal here and is not woken twice. */
  async function pass(list) {
    const mine = list.filter((w) => !checking.has(w.id));
    for (const w of mine) checking.add(w.id);
    try {
      // A check counts from when it began, so the next one is due a whole
      // interval later and lands on the timer's look `every` from now.
      const t = now();
      const results = await Promise.all(mine.map(async (w) => {
        try {
          return await kinds[w.source.kind].fingerprint(w.source, stateOf(w.id), { home });
        } catch (e) {
          return { error: e?.message || String(e) };
        }
      }));
      reload();
      const steps = [];
      mine.forEach((w, i) => {
        const cur = byId(w.id);
        // Edited or deleted while it was read: this reading is of the old source.
        if (!cur || JSON.stringify(cur.source) !== JSON.stringify(w.source)) return;
        const s = stateOf(w.id) || { id: w.id };
        // Whether the last wake is still going, as of now: a turn that ended
        // while the source was read lets this change wake.
        const busy = W.running(s, now(), isAlive);
        steps.push({ w: cur, result: results[i], ...W.step(s, results[i], t, { busy }) });
      });
      putStates(steps.map((x) => x.state));
      if (steps.length) emit('changed', { checked: steps.map((x) => x.w.id) });
      const woke = await Promise.all(steps.filter((x) => x.wake).map((x) => wakeUp(x.w, x.result.summary)));
      putStates(woke.map(({ w, wake }) => ({ ...stateOf(w.id), wake })));
      if (woke.length) emit('changed', { woke: woke.map((x) => x.id) });
      return steps.map((x) => ({ id: x.w.id, error: x.result.error || '', held: !!x.state.held, woke: woke.find((k) => k.w.id === x.w.id) || null }));
    } finally {
      for (const w of mine) checking.delete(w.id);
    }
  }

  async function wakeUp(w, summary) {
    const at = now();
    const mate = teammates.get(w.teammate);
    const id = newWakeId();
    let res;
    if (!mate) res = { error: 'its teammate is no longer on the team' };
    else {
      const text = W.wakeText({ id, watcher: w, at: R.isoIn(at), summary });
      try {
        res = await start({
          run: id,
          teammate: mate.id,
          // Where it lands is the routines' rule: the kept chat, else a new one.
          routine: { id: w.id, name: w.name, chat: { ...w.chat } },
          title: R.routineTitle(R.splitRoutine(text).routine),
          text,
        });
      } catch (e) {
        res = { error: e?.message || String(e) };
      }
    }
    const wake = res?.error
      ? { at, id, error: String(res.error).slice(0, 300) }
      : { at, id, pid: process.pid, ...(typeof res?.chat === 'string' && { chat: res.chat }) };
    return { id, w, wake };
  }

  // ------------------------------------------------------------ webhooks

  /* One event for the webhook whose address holds `token`, and what to answer
     its sender: 202 once it is on disk, 200 for one that came before, 401 for
     a signature that is missing or wrong. The wake comes after the answer. */
  function receive({ token, headers = {}, body }) {
    reload();
    const w = live().find((x) => isHook(x) && x.source.token && same(x.source.token, token));
    if (!w) return 404;
    if (w.paused) return 503;
    const t = now();
    const s = stateOf(w.id) || W.normalizeState({ id: w.id });
    const { secret } = w.source;
    if (secret && !same(`sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`, headers['x-hub-signature-256'])) {
      putStates([{ ...s, checked: t, detail: { ...s.detail, refused: t } }]);
      emit('changed', {});
      return 401;
    }
    return arrived(w, s, W.eventOf(headers, body.toString('utf8'), sha(body)), t);
  }

  function arrived(w, s, event, t) {
    const { events, known, full } = W.takeEvent(W.normalizeEvents(s.detail), event, t);
    if (full) return 429;
    putStates([{ ...s, checked: t, ...(!known && { changed: t }), detail: { ...s.detail, events } }]);
    emit('changed', {});
    if (known) return 200;
    setImmediate(() => { hand(w.id).catch(() => {}); });
    return 202;
  }

  /* Wakes the teammate with every event that waits, unless its last wake is
     still going: then they go together when that ends. A wake that could not be
     handed over is tried again on the timer, further apart each time. */
  async function hand(id) {
    if (checking.has(id)) return null;
    reload();
    const w = byId(id);
    const s = stateOf(id);
    const waiting = waitingIn(s);
    if (!w || w.paused || !waiting.length) return null;
    if (W.running(s, now(), isAlive)) {
      if (!s.held) putStates([{ ...s, held: now() }]);
      return null;
    }
    checking.add(id);
    try {
      const { wake } = await wakeUp(w, W.eventsText(waiting));
      reload();
      const cur = stateOf(id);
      if (!cur) return null;
      const told = new Set(waiting.map((e) => `${e.id} ${e.at}`));
      const events = wake.error ? cur.detail?.events : W.normalizeEvents(cur.detail).map((e) => {
        if (!told.has(`${e.id} ${e.at}`)) return e;
        const { waiting: _w, body: _b, ...rest } = e;
        return { ...rest, wake: wake.id };
      });
      putStates([{ ...cur, checked: now(), wake, held: null, fails: wake.error ? cur.fails + 1 : 0, detail: { ...cur.detail, events } }]);
      emit('changed', { woke: [wake.id] });
      return wake;
    } finally {
      checking.delete(id);
    }
  }

  // ------------------------------------------------------------ the turn

  /* The window sent a wake's message in `chat`: the turn that ends it is
     that chat's next. A wake queued behind the person's turn is not ended by
     that turn. */
  function started({ chat, run } = {}) {
    if (typeof chat !== 'string' || typeof run !== 'string' || !W.WAKE_ID.test(run)) return;
    chatWake.set(chat, run);
  }

  /* A wake's turn ended in `chat` (or, with `run`, its message was taken
     out of the queue before it went). The wake is over: a kept chat saves
     its session, as a routine's does, and a change held while it ran is
     checked at once, so it wakes once with everything since the last wake. */
  async function turnEnded({ chat, run } = {}) {
    const id = run || chatWake.get(chat);
    if (chat) chatWake.delete(chat);
    if (!id) return null;
    reload();
    const s = states.find((x) => x.wake?.id === id);
    if (!s || s.wake.ended) return null;
    const t = now();
    putStates([{ ...s, wake: { ...s.wake, ended: t } }]);
    const w = byId(s.id);
    const where = chat || s.wake.chat;
    const session = where ? sessionOf(where) : null;
    if (w && w.chat.kind === 'keep' && (session || where) && (w.chat.session !== (session || w.chat.session) || w.chat.chat !== where)) {
      mutate(() => {
        watchers = watchers.map((x) => (x.id === w.id && !x.deleted && x.chat?.kind === 'keep'
          ? { ...x, chat: { kind: 'keep', ...((session || x.chat.session) && { session: session || x.chat.session }), ...(where && { chat: where }) } }
          : x));
      });
    } else emit('changed', { ended: s.id });
    if (w && isHook(w)) return hand(w.id);
    if (!s.held || !w || w.paused) return null;
    const [res] = await pass([w]);
    return res || null;
  }

  /* Every watcher that is due. Only the process holding the routines lock
     checks on the timer. Local sources and those on the network are read
     in two passes side by side, so a slow server never holds up a folder. */
  async function tick() {
    const out = { checked: [], woke: [], failed: [] };
    hooks?.sync();
    if (!owns()) return out;
    reload();
    const t = now();
    // A second of slack: a timer that fires a hair early still checks a
    // watcher due on this look, rather than one look later.
    const again = live().filter((w) => isHook(w) && !w.paused && waitingIn(stateOf(w.id)).length && W.dueAt(w, stateOf(w.id)) <= t + 1000);
    for (const wake of await Promise.all(again.map((w) => hand(w.id)))) if (wake && !wake.error) out.woke.push(wake.id);
    const due = live().filter((w) => !isHook(w) && !w.paused && W.dueAt(w, stateOf(w.id)) <= t + 1000);
    const net = (w) => !!W.KINDS[w.source.kind]?.net;
    const done = (await Promise.all([pass(due.filter((w) => !net(w))), pass(due.filter(net))])).flat();
    for (const x of done) {
      out.checked.push(x.id);
      if (x.error) out.failed.push(x.id);
      if (x.woke) out.woke.push(x.woke.id);
    }
    return out;
  }

  function begin() {
    if (timer) return;
    tick();
    timer = setInterval(tick, TICK_MS);
    timer.unref?.();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  async function checkNow(id) {
    reload();
    const w = byId(id);
    if (!w) return { error: 'That watcher is no longer there.' };
    if (checking.has(id)) return { error: 'It is being checked now.' };
    // A webhook has nothing to read: an event of the person's own is sent.
    if (isHook(w)) {
      if (w.paused) return { error: 'Turn it on first.' };
      const status = arrived(w, stateOf(id) || W.normalizeState({ id }), { id: `id:test-${newWakeId()}`, from: 'Conn', name: 'test', body: '{"test": true}' }, now());
      return status === 202 ? { ok: true } : { error: 'Too many events are waiting.' };
    }
    const [res] = await pass([w]);
    if (!res) return { error: 'The watcher changed while it was checked. Try again.' };
    const s = stateOf(id);
    return { ok: !res.error, ...(res.error && { error: res.error }), woke: res.woke ? res.woke.wake : null, held: res.held, baseline: !res.woke && !res.error && !res.held && s?.changed === null };
  }

  // ------------------------------------------------------------ views

  function view(w) {
    const s = stateOf(w.id);
    const push = isHook(w);
    const { token: _token, secret, ...source } = w.source;
    return {
      ...w,
      // The window needs a webhook's address, never the secret behind it.
      ...(push && { source, hook: { ...hooks?.addressOf(w.source), secret: !!secret, refused: s?.detail?.refused || null, events: W.normalizeEvents(s?.detail).slice(-SHOWN).reverse().map(({ body: _b, ...e }) => ({ ...e, words: W.eventWords(e) })) } }),
      sentence: push ? W.sourceWords(w.source, home) : `${W.sourceWords(w.source, home)}, ${W.everyWords(w.every)}`,
      state: s && { checked: s.checked, changed: s.changed, error: s.error, fails: s.fails, wake: s.wake, baseline: !!s.print, held: s.held, running: W.running(s, now(), isAlive) },
      next: w.paused || push ? null : W.dueAt(w, s),
    };
  }

  function list({ teammate } = {}) {
    reload();
    return { watchers: live().filter((w) => !teammate || w.teammate === teammate).map(view) };
  }

  // ------------------------------------------------------------ editing

  function create(raw = {}) {
    const mate = teammates.get(raw.teammate);
    if (!mate) return { error: 'That teammate is no longer on your team.', problems: ['that teammate is no longer on your team.'] };
    reload();
    const w = W.normalize({ ...raw, id: newId(), teammate: mate.id, paused: raw.paused === true });
    const wrong = W.problems({ ...raw, ...w }, live());
    if (wrong.length) return { error: wrong[0], problems: wrong };
    const t = now();
    if (isHook(w)) w.source.token = crypto.randomBytes(16).toString('hex');
    // The kept chat is the first wake's, never one the caller names.
    Object.assign(w, { created: t, updated: t, since: t, chat: { kind: w.chat.kind } });
    mutate(() => { watchers.push(w); });
    return { watcher: view(w) };
  }

  function update(id, patch = {}) {
    reload();
    const base = byId(id);
    if (!base) return { error: 'That watcher is no longer there.', problems: ['that watcher is no longer there.'] };
    // A webhook keeps its address, and its secret unless a new one is given ('' takes it off).
    if (patch.source?.kind === 'hook' && isHook(base)) patch = { ...patch, source: { ...patch.source, token: base.source.token, secret: patch.source.secret ?? base.source.secret } };
    const next = W.normalize({ ...base, ...patch, id: base.id, teammate: base.teammate, created: base.created, source: patch.source ?? base.source });
    // The raw source, so a kind that does not exist is refused, not read as a folder.
    const wrong = W.problems({ ...next, source: patch.source ?? next.source }, live());
    if (wrong.length) return { error: wrong[0], problems: wrong };
    next.updated = Math.max(now(), base.updated + 1);
    // A new source, or one turned back on, starts from a new baseline: a
    // change made while it was paused is never reported. A webhook has no
    // baseline, and what it accepted and remembers stays.
    const moved = JSON.stringify(next.source) !== JSON.stringify(base.source);
    if (!(isHook(next) && isHook(base)) && (moved || (base.paused && !next.paused))) next.since = next.updated;
    // The kept chat stays unless the choice moved: switched back to one
    // chat, the next wake starts a fresh one, as a routine's does.
    next.chat = patch.chat && next.chat.kind !== base.chat.kind ? { kind: next.chat.kind } : base.chat;
    mutate(() => { watchers = watchers.map((w) => (w.id === id ? next : w)); });
    return { watcher: view(next) };
  }

  function remove(id) {
    reload();
    const w = byId(id);
    if (!w) return { error: 'That watcher is no longer there.' };
    mutate(() => { watchers = watchers.map((x) => (x.id === id ? { id, deleted: true, updated: now() } : x)); });
    return { ok: true };
  }

  // A teammate deleted: its watchers go with it.
  function removeTeammate(teammateId) {
    reload();
    const gone = live().filter((w) => w.teammate === teammateId);
    if (!gone.length) return 0;
    mutate(() => { watchers = watchers.map((x) => (x.teammate === teammateId && !x.deleted ? { id: x.id, deleted: true, updated: now() } : x)); });
    return gone.length;
  }

  return {
    receive, hookSources: () => { reload(); return live().filter((w) => isHook(w) && !w.paused).map((w) => w.source); },
    list, create, update, remove, removeTeammate, checkNow, tick, begin, stop, started, turnEnded,
    get: (id) => byId(id),
    state: (id) => stateOf(id),
  };
}

module.exports = {
  createWatchers, readWatchers, readStates, pageLines, feedItems, KINDS,
  FILE_NAME: 'watchers.json', STATE_NAME: 'watchers-state.json',
};
