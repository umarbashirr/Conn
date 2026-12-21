/* The plan meters: what main reads (plan-limits.js) and which windows the
   rail draws (plan-windows.js).

     node scripts/plan-meters-check.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';

const require = createRequire(import.meta.url);
const { fromClaude, fromCodex, mergePlan } = require('../src/main/plan-limits.js');
const { metersOf, windowName, isSession, resetWhen } = await import('../src/renderer/ui/shell/plan-windows.js');

const H = 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const secs = (ms) => Math.round(ms / 1000);

{
  // ChatGPT Go: one 30-day window, as a transcript writes it.
  const go = fromCodex({ plan_type: 'go', primary: { used_percent: 2, window_minutes: 43200, resets_at: secs(now + 200 * H) }, secondary: null, asOf: now });
  assert.equal(go.windows.length, 1);
  assert.equal(go.windows[0].minutes, 43200);
  const m = metersOf(go);
  assert.equal(m.session, null);
  assert.equal(m.weekly?.id, 'primary', 'a 30-day window is the long ring');
  assert.equal(windowName(m.weekly), '30-day');
  console.log('PASS ChatGPT Go: its one 30-day window gets a meter');
}

{
  // Plus: five-hour primary and weekly secondary.
  const plus = fromCodex({ plan_type: 'plus', primary: { used_percent: 40, window_minutes: 300, resets_at: secs(now + H) }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: secs(now + 90 * H) } });
  const m = metersOf(plus);
  assert.equal(m.session.id, 'primary');
  assert.equal(m.weekly.id, 'secondary');
  assert.equal(windowName(m.session), '5-hour');
  assert.equal(windowName(m.weekly), 'Weekly');
  // A reading from before windows carried their length still works.
  const old = { windows: [{ id: 'primary', label: '5-hour session' }, { id: 'secondary', label: 'Weekly' }] };
  assert.equal(metersOf(old).session.id, 'primary');
  assert.equal(metersOf(old).weekly.id, 'secondary');
  assert.equal(isSession({ id: 'primary', label: '30-day' }), false);
  console.log('PASS Plus: a five-hour and a weekly ring, by length');
}

{
  // Claude: the all-models weekly window over a per-model one.
  const c = fromClaude({ subscription_type: 'max', rate_limits: {
    five_hour: null,
    seven_day_opus: { utilization: 50, resets_at: iso(now + 90 * H) },
    seven_day: { utilization: 27, resets_at: iso(now + 90 * H) },
  } });
  const m = metersOf(c);
  assert.equal(m.session, null);
  assert.equal(m.weekly.id, 'seven_day');
  console.log('PASS Claude: the weekly all-models window is the ring');
}

{
  const w = (id, usedPercent, resetsAt, asOf = now) => ({ id, label: id, minutes: id === 'five_hour' ? 300 : 10080, usedPercent, resetsAt, asOf });
  const plan = (...windows) => ({ name: 'max', windows, extra: null });
  const r = iso(now + 50 * H);
  const pct = (p, id) => p.windows.find((x) => x.id === id)?.usedPercent;

  assert.equal(pct(mergePlan(plan(w('seven_day', 27, r)), plan(w('seven_day', 0, r)), now), 'seven_day'), 27, 'a 0% read in the same window does not win');
  assert.equal(pct(mergePlan(plan(w('seven_day', 27, r)), plan(w('seven_day', 0, null)), now), 'seven_day'), 27, 'nor one with no reset');
  assert.equal(pct(mergePlan(plan(w('seven_day', 27, r)), plan(w('seven_day', 31, r)), now), 'seven_day'), 31, 'use going up shows');
  const next = iso(now + 200 * H);
  assert.equal(pct(mergePlan(plan(w('seven_day', 80, r)), plan(w('seven_day', 1, next)), now), 'seven_day'), 1, 'a new window replaces the old');
  assert.equal(pct(mergePlan(plan(w('seven_day', 1, next)), plan(w('seven_day', 80, r)), now), 'seven_day'), 1, 'an old window never replaces a new one');
  const past = iso(now - H);
  assert.equal(pct(mergePlan(plan(w('seven_day', 80, past)), plan(w('seven_day', 3, r)), now), 'seven_day'), 3, 'a window that reset is dropped');
  const kept = mergePlan(plan(w('five_hour', 40, iso(now + H)), w('seven_day', 27, r)), plan(w('seven_day', 27, r)), now);
  assert.equal(pct(kept, 'five_hour'), 40, 'a window one read lacks is kept until it resets');
  assert.equal(mergePlan(plan(w('five_hour', 40, past)), plan(w('seven_day', 27, r)), now).windows.some((x) => x.id === 'five_hour'), false, '... and not after');
  assert.equal(pct(mergePlan(plan(w('seven_day', 27, r)), null, now), 'seven_day'), 27, 'a failed read keeps the last one');
  assert.equal(mergePlan(null, null, now), null);
  console.log('PASS mergePlan: a stale or failed read cannot show 0% or drop a meter');
}

{
  const base = new Date(2026, 11, 21, 12, 0).getTime();
  assert.match(resetWhen(new Date(2026, 11, 21, 22, 38).toISOString(), base), /10:38/);
  assert.match(resetWhen(new Date(2026, 11, 24, 9, 0).toISOString(), base), /^\D+ /, 'within the week: a weekday');
  assert.match(resetWhen(new Date(2026, 11, 29, 22, 38).toISOString(), base), /29/, 'past a week: the date');
  assert.equal(resetWhen(new Date(base - 1000).toISOString(), base), '');
  console.log('PASS resetWhen: a 30-day reset says its date');
}

console.log('\nall plan meter checks passed');
