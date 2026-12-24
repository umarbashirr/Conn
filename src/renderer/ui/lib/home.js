/* What Home draws, as plain functions over plain rows so a check under plain
   node can hold them (scripts/home-check.mjs): how far off a run is, the next
   few runs across the team and the week they fall in, routines that went
   wrong, and what the team finished lately. The stores
   (shell/teammate-status.js and the routines store) hand these their rows. */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* "in 12 min", "in 1 h 20 min", "in 5 h", "in 2 days": how far off a time is,
   to the minute, which is as often as the scheduler's clock is read. */
export function countdown(ms, now) {
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return '';
  const d = ms - now;
  if (d <= 0) return 'now';
  if (d < MINUTE) return 'in under a minute';
  if (d < HOUR) return `in ${Math.round(d / MINUTE)} min`;
  if (d < 3 * HOUR) {
    const h = Math.floor(d / HOUR);
    const m = Math.round((d - h * HOUR) / MINUTE);
    return m ? `in ${h} h ${m} min` : `in ${h} h`;
  }
  if (d < DAY) return `in ${Math.round(d / HOUR)} h`;
  const days = Math.round(d / DAY);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/* What comes next across the team: each routine that is on, once, at its
   next run, soonest first, at most `n`. One row a routine, not the next `n`
   runs, or a daily routine fills the list and a weekly one never shows. The
   scheduler's own list gives the run (and whether it is skipped, so the skip
   can be taken back where it was made); a routine whose next run is past
   that list's end falls back to its own next time. */
export function comingUp(data, n = 5) {
  if (!data) return [];
  const out = [];
  for (const r of (data.routines || []).filter((x) => x.on)) {
    const run = (data.upcoming || []).find((u) => u.routine === r.id);
    const at = run ? run.at : Date.parse(r.next?.[0] || '') || Number(r.next?.[0]) || 0;
    if (!at) continue;
    out.push({ ...(run || { routine: r.id, at }), name: r.name, teammate: r.teammate });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, n);
}

// Midnight at the start of the day holding `ms`, and `days` further on. By the
// calendar rather than by 24 hours, or a clock change splits a day in two.
export function dayStart(ms, days = 0) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  if (days) d.setDate(d.getDate() + days);
  return d.getTime();
}

/* "Good morning": by the clock on the wall. The small hours are still the
   evening to someone who is up in them. */
export function greeting(ms) {
  const h = new Date(ms).getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  return 'Good evening';
}

// "Today", "Yesterday", "Tomorrow", else "Thu 17 Dec".
export function dayName(ms, now) {
  const day = dayStart(ms);
  if (day === dayStart(now)) return 'Today';
  if (day === dayStart(now, -1)) return 'Yesterday';
  if (day === dayStart(now, 1)) return 'Tomorrow';
  return new Date(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

// How long after its time a run may still be on its way into the ledger.
const GRACE = 5 * MINUTE;

/**
 * The days from today on, each with the runs that fall in it: `n` days of
 * { start, runs: [{ routine, at, name, teammate, skipped, run }] }. A run that
 * has already been taken up carries the ledger's entry for it. One that
 * never will be is left out: its routine is off, or its time went by.
 */
export function daysAhead(data, n = 7) {
  if (!data) return [];
  const byId = new Map((data.routines || []).map((r) => [r.id, r]));
  const taken = new Map((data.runs || []).filter((e) => e.due).map((e) => [`${e.routine}@${Date.parse(e.due)}`, e]));
  const all = (data.week || []).flatMap((o) => {
    const r = byId.get(o.routine);
    const run = taken.get(`${o.routine}@${o.at}`) || null;
    if (!r || (!run && (!r.on || o.at < data.now - GRACE))) return [];
    const skipped = run ? run.state === 'skipped' : (r.skips || []).some((s) => Date.parse(s) === o.at);
    return [{ routine: r.id, at: o.at, name: r.name, teammate: r.teammate, skipped, run }];
  }).sort((a, b) => a.at - b.at);
  return Array.from({ length: n }, (_, i) => {
    const start = dayStart(data.now, i);
    const end = dayStart(data.now, i + 1);
    return { start, runs: all.filter((o) => o.at >= start && o.at < end) };
  });
}

// A routine is switched off after this many failures in a row
// (LIMITS.fails in shared/routine.js).
const FAILS_OFF = 3;
const TROUBLE_FOR = 7 * DAY;
const WHEN = (e) => Date.parse(e.due || '') || e.startedAt || e.at || 0;

/**
 * Routines whose newest run went wrong, newest first: it failed, or its time
 * passed with Conn shut. One a routine, gone once a later run ends well or is
 * under way, and never for a routine the person has turned off (one turned
 * off by failing still counts). `count` is how many went wrong in a row.
 */
export function troubles({ runs = [], routines = [], dismissed = [], now = 0 } = {}) {
  const put = new Set(dismissed);
  const out = [];
  for (const r of routines) {
    const mine = runs.filter((e) => e.routine === r.id && e.state !== 'skipped').sort((a, b) => WHEN(b) - WHEN(a));
    const last = mine[0];
    if (!last || (last.state !== 'failed' && last.state !== 'missed')) continue;
    if (put.has(last.id) || now - WHEN(last) > TROUBLE_FOR) continue;
    const off = !r.on;
    if (off && (r.failStreak || 0) < FAILS_OFF) continue;
    let count = 0;
    while (mine[count]?.state === last.state) count += 1;
    out.push({ id: `trouble:${last.id}`, kind: last.state, routine: r.id, name: r.name, teammate: r.teammate, why: last.why || '', at: WHEN(last), count, off, run: last });
  }
  return out.sort((a, b) => b.at - a.at);
}

const RUN_ENDED = new Set(['done', 'failed', 'stopped']);

// The same reply, whichever of the two cut it shorter or kept its marks.
const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function sameWords(a, b) {
  const x = plain(a);
  const y = plain(b);
  const n = Math.min(x.length, y.length, 60);
  return n >= 12 && x.slice(0, n) === y.slice(0, n);
}

/**
 * What the team finished lately, newest first: the last reply of each of its
 * chats that is not mid-turn or waiting, and routine runs that ended. A
 * routine run's chat already says its result as the run, so the chat's own
 * entry gives way to the run unless something was said there after it.
 *
 * @param {{ chats: object[], runs: object[] }} rows
 *   chats: { teammate, key, id, at, reply, title, busy, waiting }
 *   runs: the routines ledger's entries
 */
export function recentlyDone({ chats = [], runs = [] } = {}, limit = 8) {
  const ended = runs
    .filter((r) => RUN_ENDED.has(r.state) && r.teammate)
    .map((r) => ({
      kind: 'run', id: `run:${r.id}`, teammate: r.teammate, at: r.endedAt || r.startedAt || r.at || 0,
      title: r.name || 'Routine', line: r.reply || (r.state === 'failed' ? r.why || '' : ''), state: r.state, run: r,
    }));
  /* The chat is known by its key in the window that ran it and by its session
     after a restart, when the time on it is its file's, written to again well
     after the run. So one that still ends in the run's own words is the run,
     whatever its time says. */
  const saidByRun = (c, at) => ended.some((e) => {
    const linked = [e.run.chat, e.run.session].some((k) => k && (k === c.key || k === c.id));
    if (linked && at <= e.at + MINUTE) return true;
    return e.teammate === c.teammate && (linked || Math.abs(at - e.at) < DAY) && sameWords(c.reply, e.line);
  });
  const turns = chats
    .filter((c) => c.teammate && !c.busy && !c.waiting && (c.reply || c.title))
    .map((c) => ({
      kind: 'turn', id: `chat:${c.key || c.id}`, teammate: c.teammate, at: c.replyAt || c.at || 0,
      title: c.title || 'Chat', line: c.reply || '', state: c.failed ? 'failed' : 'done', chat: c,
    }))
    .filter((t) => t.at > 0 && !saidByRun(t.chat, t.at));
  return [...ended, ...turns].sort((a, b) => b.at - a.at).slice(0, limit);
}

// Finished things under the day they finished: [{ day, label, items }], in
// the order they came.
export function byDay(items, now) {
  const out = [];
  for (const it of items) {
    const day = dayStart(it.at);
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(it);
    else out.push({ day, label: dayName(it.at, now), items: [it] });
  }
  return out;
}
