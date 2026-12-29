'use strict';
/* The chat lists that cost a process to ask for, remembered.
 *
 * Every CLI but Claude Code is asked for its chats through a process of its
 * own, and starting all of them takes about fifteen seconds of CPU and 700 MB.
 * The rail asks again each time the window gets focus, so asking every time
 * either keeps them all running or starts them all over.
 *
 * A remembered list is used while nothing suggests it moved:
 *   - Conn has not run the agent since shortly before the list was read. The
 *     wait is for what a CLI writes after a turn, such as a chat's title.
 *   - Where the CLI's own store can be statted (storeStamp), it is unchanged.
 *     A chat written outside Conn shows on the next refresh.
 *   - Where it cannot, the list is under FRESH_MS old.
 *
 * A CLI that could not be asked answers null, which is not the same as having
 * no chats: the last list it gave stands until it answers again.
 *
 * The lists are kept in `file` for the next launch, so the rail has them at
 * once and no CLI has to start for that. Unless the CLI's store says a list has
 * not moved, it is asked for again after `idle`, one CLI at a time, and
 * `changed` is called when the answer is another. */
const fs = require('fs');
const path = require('path');

const FRESH_MS = 10 * 60 * 1000;
const SETTLE_MS = 2 * 60 * 1000;
// A folder not opened for this long is asked about anew.
const KEEP_MS = 60 * 24 * 60 * 60 * 1000;

function createSessionLists({ now = Date.now, file = null, idle = Promise.resolve(), changed = () => {} } = {}) {
  const kept = read();      // provider -> Map(dir -> { rows, at, stamp, whole, last })
  const usedAt = new Map(); // provider -> when Conn last ran or changed it
  const behind = new Map(); // provider -> Map(dir -> history), to ask again
  let asking = false;

  function read() {
    const out = new Map();
    try {
      for (const [provider, dirs] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        const fit = Object.entries(dirs).filter(([, e]) => Array.isArray(e.rows) && now() - e.at < KEEP_MS);
        // `last`: from the launch before.
        out.set(provider, new Map(fit.map(([dir, e]) => [dir, { ...e, last: true }])));
      }
    } catch {}
    return out;
  }

  function save() {
    if (!file) return;
    const all = Object.fromEntries([...kept].map(([provider, dirs]) => [provider, Object.fromEntries(dirs)]));
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
    } catch {}
  }

  function fresh(provider, entry, stamp) {
    if (!entry?.whole) return false;
    if (usedAt.has(provider) && entry.at < usedAt.get(provider) + SETTLE_MS) return false;
    if (stamp !== undefined) return stamp !== null && stamp === entry.stamp;
    if (entry.last) return false; // whatever ran since is not known
    return now() - entry.at < FRESH_MS;
  }

  async function list(provider, history, dir) {
    if (!history.startsProcess) return (await history.listSessions(dir)) || [];
    if (!kept.has(provider)) kept.set(provider, new Map());
    const dirs = kept.get(provider);
    // Taken before the question, so a write while it is being answered counts.
    const stamp = history.storeStamp?.();
    const entry = dirs.get(dir);
    if (fresh(provider, entry, stamp)) return entry.rows;
    if (entry?.last && !usedAt.has(provider)) {
      if (!behind.has(provider)) behind.set(provider, new Map());
      behind.get(provider).set(dir, history);
      askBehind();
      return entry.rows;
    }
    return ask(provider, history, dir, stamp);
  }

  async function ask(provider, history, dir, stamp) {
    const dirs = kept.get(provider);
    const at = now();
    const answer = await Promise.resolve(history.listSessions(dir)).catch(() => null);
    if (!answer) return dirs.get(dir)?.rows || [];
    const rows = answer.map(({ unresolved, ...row }) => row);
    dirs.set(dir, { rows, at, stamp, whole: !answer.some((r) => r.unresolved) });
    if (kept.get(provider) === dirs) save(); // unless one was deleted meanwhile
    return rows;
  }

  async function askBehind() {
    if (asking) return;
    asking = true;
    await idle;
    while (behind.size) {
      const [provider, dirs] = behind.entries().next().value;
      behind.delete(provider);
      const moved = await Promise.all([...dirs].map(async ([dir, history]) => {
        const entry = kept.get(provider)?.get(dir);
        if (!entry?.last) return false; // asked since
        const rows = await ask(provider, history, dir, history.storeStamp?.());
        entry.last = false; // asked, even if it did not answer
        return JSON.stringify(rows) !== JSON.stringify(entry.rows);
      }));
      if (moved.includes(true)) changed();
    }
    asking = false;
  }

  const used = (provider) => { usedAt.set(provider, now()); };

  // A chat was deleted: a list that still has it must not come back, not even
  // as the last good one.
  function forget(provider) {
    kept.delete(provider);
    used(provider);
    save();
  }

  return { list, used, forget };
}

module.exports = { createSessionLists, FRESH_MS, SETTLE_MS };
