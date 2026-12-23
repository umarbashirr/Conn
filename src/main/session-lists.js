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
 * no chats: the last list it gave stands until it answers again. */
const FRESH_MS = 10 * 60 * 1000;
const SETTLE_MS = 2 * 60 * 1000;

function createSessionLists({ now = Date.now } = {}) {
  const kept = new Map();   // provider -> Map(dir -> { rows, at, stamp, whole })
  const usedAt = new Map(); // provider -> when Conn last ran or changed it

  function fresh(provider, entry, stamp) {
    if (!entry?.whole) return false;
    if (usedAt.has(provider) && entry.at < usedAt.get(provider) + SETTLE_MS) return false;
    if (stamp !== undefined) return stamp !== null && stamp === entry.stamp;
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
    const at = now();
    const answer = await Promise.resolve(history.listSessions(dir)).catch(() => null);
    if (!answer) return dirs.get(dir)?.rows || [];
    const rows = answer.map(({ unresolved, ...row }) => row);
    dirs.set(dir, { rows, at, stamp, whole: !answer.some((r) => r.unresolved) });
    return rows;
  }

  const used = (provider) => { usedAt.set(provider, now()); };

  // A chat was deleted: a list that still has it must not come back, not even
  // as the last good one.
  function forget(provider) {
    kept.delete(provider);
    used(provider);
  }

  return { list, used, forget };
}

module.exports = { createSessionLists, FRESH_MS, SETTLE_MS };
