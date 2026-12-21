/* Which of a plan's windows the meters draw, and what each is called (pure,
   so scripts/plan-meters-check.mjs can test it). */

// A window's length in minutes: main says (plan-limits.js), and a reading
// from before it did is told by Claude's names or Codex's labels.
const minutesOf = (w) => {
  if (w?.minutes) return w.minutes;
  if (w?.id === 'five_hour') return 300;
  if (/^seven_day/.test(w?.id || '') || /week/i.test(w?.label || '')) return 10080;
  const n = /^(\d+)-(minute|hour|day)/.exec(w?.label || '');
  return n ? Number(n[1]) * { minute: 1, hour: 60, day: 1440 }[n[2]] : null;
};
// A session window is a day or shorter; anything longer is a long window.
export const isSession = (w) => { const m = minutesOf(w); return m != null && m <= 1440; };

// What a window is called on a meter: "5-hour", "Weekly", "30-day".
export const windowName = (w) => {
  const m = minutesOf(w);
  if (m === 10080) return 'Weekly';
  if (m && m % 1440 === 0) return `${m / 1440}-day`;
  if (m && m % 60 === 0) return `${m / 60}-hour`;
  return w?.label || 'Plan';
};

// A window whose reset has passed has nothing spent in it yet.
export const used = (w) => {
  if (!w) return null;
  if (w.resetsAt && Date.parse(w.resetsAt) <= Date.now()) return 0;
  return Math.max(0, Math.min(100, Number(w.usedPercent) || 0));
};

/* The session window and the long one. Claude's all-models weekly window
   comes before its per-model ones; else the longest. A window of unknown
   length still shows, as the long one, so a plan never goes without a meter. */
export function metersOf(plan) {
  const windows = plan?.windows || [];
  const session = windows.filter(isSession).sort((a, b) => minutesOf(a) - minutesOf(b))[0] || null;
  const long = windows.filter((w) => !isSession(w));
  const weekly = long.find((w) => w.id === 'seven_day')
    || long.slice().sort((a, b) => (minutesOf(b) || 0) - (minutesOf(a) || 0))[0] || null;
  return { session, weekly };
}

// When a window resets, for a tooltip or a line: "10:38 PM" today, "Tue
// 10:38 PM" within the week, and the date past that, where a weekday alone
// would name the wrong one (a 30-day window).
export function resetWhen(iso, now = Date.now()) {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now) return '';
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === new Date(now).toDateString()) return time;
  if (at.getTime() - now < 6 * 24 * 3600 * 1000) return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return at.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
