/* The Conn bar's presentation (docs/plans/desktop/plan.md, Data shape): a
   small state machine over the phone's team view, pure so a table can test it.

     hidden ─ need, reply or step ─▶ peek ─ expand ─▶ open ─ collapse ─▶ peek ─▶ hidden

   With "show when idle" on, `idle` (the Conn mark) stands in for `hidden`.

   What the bar is about is `focus`: a need, a reply or a working step.
   Needs come first: one peeks until it is answered or gone, and a reply or a
   step never takes the bar from it. A working chat holds the bar for as long
   as its turn runs, its step kept current; a reply peeks for a few seconds
   over it, unless the pointer is on it, and the bar rests back on what is
   still working. An open card is never swapped out from under the person:
   what arrives meanwhile is only remembered, and shows when the card closes.

   step(state, event, { idle }) → state. Events:
     { type: 'team', team, now }   a new team view
     { type: 'tick', now }         time passing
     { type: 'expand' }            the peek was clicked (a need or a reply)
     { type: 'collapse' }          the open card was closed
     { type: 'next' }              the next need, when several wait
     { type: 'hold' } / { type: 'release', now }   the pointer is on the bar / left it
     { type: 'dismiss' }           a reply or a step put away */

export const PEEK_MS = { reply: 6000 };
// After the pointer leaves, a peek stays this long before it hides.
export const LINGER_MS = 1500;

export const initial = { mode: 'hidden', focus: null, until: 0, held: false, needs: [], replies: [], steps: {}, primed: false };

export const replyKey = (d) => `${d.chat}@${d.at}`;

// What the bar shows when nothing timed is up: the oldest need, else the
// chat it was last on if that one still works, else any working chat, else
// nothing.
function rest(s, idle) {
  if (s.needs.length) return { ...s, mode: 'peek', focus: { kind: 'need', id: s.needs[0] }, until: 0 };
  const working = Object.keys(s.steps);
  if (working.length) {
    const id = s.focus?.kind === 'step' && working.includes(s.focus.id) ? s.focus.id : working[0];
    return { ...s, mode: 'peek', focus: { kind: 'step', id }, until: 0 };
  }
  return { ...s, mode: idle ? 'idle' : 'hidden', focus: null, until: 0 };
}

const showsNeed = (s) => s.focus?.kind === 'need';

function onTeam(s, team, now, idle) {
  const needs = (team?.needs || []).map((n) => n.id);
  const replies = (team?.done || []).map(replyKey);
  const steps = Object.fromEntries((team?.working || []).map((w) => [w.chat, w.step]));
  const fresh = {
    needs: needs.filter((id) => !s.needs.includes(id)),
    replies: s.primed ? replies.filter((k) => !s.replies.includes(k)) : [],
  };
  let next = { ...s, needs, replies, steps, primed: true };

  // What the bar was on went away: an answered need, a step whose turn ended.
  const gone = (f) => (f.kind === 'need' && !needs.includes(f.id)) || (f.kind === 'step' && !(f.id in steps));
  if (next.focus && gone(next.focus)) next = rest(next, idle);

  if (next.mode === 'open') return next;
  if (fresh.needs.length) {
    // A need already peeking keeps the bar; the count says there is another.
    return showsNeed(next) ? next : { ...next, mode: 'peek', focus: { kind: 'need', id: fresh.needs[0] }, until: 0 };
  }
  if (showsNeed(next)) return next;
  if (fresh.replies.length) return { ...next, mode: 'peek', focus: { kind: 'reply', id: fresh.replies[0] }, until: now + PEEK_MS.reply };
  // A step on the bar stays while its turn runs, its row read live, so
  // another chat's step does not take the bar from it (the row counts the
  // others), and a step does not cut a reply short.
  return next.focus ? next : rest(next, idle);
}

export function step(s, e, { idle = false } = {}) {
  switch (e.type) {
    case 'team': return onTeam(s, e.team, e.now, idle);
    case 'tick':
      if (s.mode !== 'peek' || !s.until || s.held || e.now < s.until) return s;
      return rest(s, idle);
    case 'expand':
      if (s.mode !== 'peek' || (s.focus?.kind !== 'need' && s.focus?.kind !== 'reply')) return s;
      return { ...s, mode: 'open', until: 0 };
    case 'collapse':
      if (s.mode !== 'open') return s;
      return showsNeed(s) && s.needs.includes(s.focus.id) ? { ...s, mode: 'peek' } : rest(s, idle);
    case 'next': {
      if (!showsNeed(s) || s.needs.length < 2) return s;
      const at = s.needs.indexOf(s.focus.id);
      return { ...s, focus: { kind: 'need', id: s.needs[(at + 1) % s.needs.length] } };
    }
    case 'hold': return s.held ? s : { ...s, held: true };
    case 'release': {
      if (!s.held) return s;
      const until = s.until ? Math.max(s.until, e.now + LINGER_MS) : 0;
      return { ...s, held: false, until };
    }
    case 'dismiss':
      if (s.mode !== 'peek' || showsNeed(s)) return s;
      return rest(s, idle);
    case 'idle':
      // "Show when idle" was turned on or off.
      return s.mode === 'hidden' || s.mode === 'idle' ? rest(s, idle) : s;
    default: return s;
  }
}

/* What to draw: the mode, the row the bar is on, and how many other needs
   wait. Null rows (a need answered a moment ago, before the next view) draw
   as the rest state. */
export function shown(s, team) {
  if (!s.focus) return { mode: s.mode, kind: null, row: null, more: 0, others: 0 };
  const { kind, id } = s.focus;
  const row = kind === 'need' ? team?.needs?.find((n) => n.id === id)
    : kind === 'reply' ? team?.done?.find((d) => replyKey(d) === id)
      : team?.working?.find((w) => w.chat === id);
  const more = kind === 'need' ? Math.max(0, s.needs.length - 1) : s.needs.length;
  // How many other chats are working, for a step's row.
  const others = kind === 'step' ? Math.max(0, Object.keys(s.steps).length - 1) : 0;
  return row ? { mode: s.mode, kind, row, more, others } : { mode: s.mode === 'open' || s.mode === 'peek' ? 'hidden' : s.mode, kind: null, row: null, more: 0, others: 0 };
}
