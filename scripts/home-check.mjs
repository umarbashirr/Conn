/* Home's logic in plain node: the countdown words, the next runs across the
   team and the days they fall in, routines that went wrong, and what the team
   finished lately. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { byDay, countdown, comingUp, dayName, dayStart, daysAhead, greeting, recentlyDone, troubles } = await import('../src/renderer/ui/lib/home.js');

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;
const H = 60 * MIN;

assert.equal(countdown(NOW - 1, NOW), 'now', 'a time gone by is now');
assert.equal(countdown(NOW + 30 * 1000, NOW), 'in under a minute');
assert.equal(countdown(NOW + 12 * MIN, NOW), 'in 12 min');
assert.equal(countdown(NOW + 80 * MIN, NOW), 'in 1 h 20 min');
assert.equal(countdown(NOW + 2 * H, NOW), 'in 2 h');
assert.equal(countdown(NOW + 5 * H + 10 * MIN, NOW), 'in 5 h');
assert.equal(countdown(NOW + 26 * H, NOW), 'in 1 day');
assert.equal(countdown(NOW + 70 * H, NOW), 'in 3 days');
assert.equal(countdown(Number.NaN, NOW), '', 'no time, no words');

const data = {
  routines: [
    { id: 'r1', name: 'Morning sweep', teammate: 'ada', on: true },
    { id: 'r2', name: 'Weekly notes', teammate: 'dex', on: false },
    { id: 'r3', name: 'Lunch check', teammate: 'sana', on: true },
  ],
  upcoming: [
    { routine: 'r1', at: NOW + H },
    { routine: 'r2', at: NOW + 2 * H },
    { routine: 'r3', at: NOW + 3 * H, skipped: true },
    { routine: 'r1', at: NOW + 25 * H },
    { routine: 'r3', at: NOW + 27 * H },
    { routine: 'r1', at: NOW + 49 * H },
    { routine: 'r3', at: NOW + 51 * H },
  ],
};
const next = comingUp(data, 5);
assert.deepEqual(next.map((u) => [u.routine, u.at - NOW]), [
  ['r1', H], ['r3', 3 * H],
], 'each routine that is on, once, at its next run, soonest first');
assert.equal(next[0].name, 'Morning sweep');
assert.equal(next[0].teammate, 'ada');
assert.equal(next[1].skipped, true, 'a skipped run says so');
const later = comingUp({ routines: [{ id: 'w', name: 'Weekly', teammate: 'sana', on: true, next: [new Date(NOW + 100 * H).toISOString()] }], upcoming: [] });
assert.deepEqual(later.map((u) => [u.routine, u.at - NOW]), [['w', 100 * H]], 'a routine past the list falls back to its own next time');
assert.deepEqual(comingUp(null), [], 'nothing loaded, nothing coming up');

const done = recentlyDone({
  chats: [
    { teammate: 'ada', key: 'c1', id: 's1', at: NOW - 5 * MIN, reply: 'Cart page is fixed.', title: 'Fix cart' },
    { teammate: 'dex', key: 'c2', id: 's2', at: NOW - MIN, reply: 'Still going', busy: true },
    { teammate: 'sana', key: 'c3', id: 's3', at: NOW - 10 * MIN, reply: 'Morning notes written.' },
    { teammate: null, key: 'c4', id: 's4', at: NOW, reply: 'A plain chat' },
    { teammate: 'ada', key: 'c5', id: 's5', at: NOW - 2 * MIN, reply: 'Waiting', waiting: true },
  ],
  runs: [
    { id: 'run1', teammate: 'sana', name: 'Morning notes', state: 'done', endedAt: NOW - 10 * MIN, chat: 'c3', reply: 'Morning notes written.' },
    { id: 'run2', teammate: 'dex', name: 'Weekly notes', state: 'running', startedAt: NOW - MIN },
    { id: 'run3', teammate: 'ada', name: 'Sweep', state: 'failed', endedAt: NOW - 20 * MIN },
  ],
});
assert.deepEqual(done.map((d) => d.id), ['chat:c1', 'run:run1', 'run:run3'],
  'finished chats and ended runs, newest first; a run stands for its own chat, running and waiting ones and plain chats stay out');
assert.equal(done[2].state, 'failed', 'a failed run says so');
assert.equal(recentlyDone({ chats: Array.from({ length: 20 }, (_, i) => ({ teammate: 'ada', key: `k${i}`, id: `s${i}`, at: NOW - i, reply: 'x' })) }).length, 8, 'eight at most');

// After a restart the run's chat has no key, only its session, and its file is
// written to long after the run: still the run, once.
const again = recentlyDone({
  chats: [
    { teammate: 'sana', id: 's9', at: NOW - 2 * H, reply: '**No check today**: the 22nd is not one of the days.', title: 'Bills routine' },
    { teammate: 'sana', id: 'other', at: NOW - 3 * H, reply: 'No check today, the 22nd is not one of the days', title: 'Bills routine' },
    { teammate: 'dex', id: 'dx', at: NOW - 3 * H, reply: 'No check today, the 22nd is not one of the days', title: 'Asked by hand' },
    { teammate: 'sana', id: 's8', at: NOW - H, replyAt: NOW - 90 * MIN, reply: 'And here is the answer to your follow up.', title: 'Notes routine' },
  ],
  runs: [
    { id: 'a', teammate: 'sana', name: 'Bills', state: 'done', endedAt: NOW - 5 * H, chat: 'gone', session: 's9', reply: 'No check today: the 22nd is not one of the days.' },
    { id: 'b', teammate: 'sana', name: 'Notes', state: 'done', endedAt: NOW - 6 * H, session: 's8', reply: 'Morning notes written.' },
    { id: 'c', teammate: 'sana', name: 'Sweep', state: 'failed', endedAt: NOW - 7 * H, why: 'The turn ended with an error.' },
  ],
});
assert.deepEqual(again.map((d) => d.id), ['chat:s8', 'chat:dx', 'run:a', 'run:b', 'run:c'],
  'a run and its chat are one row; another teammate, or something said after the run, keeps its own');
assert.equal(again[0].at, NOW - 90 * MIN, 'a chat is placed by when it last replied, not by its file');
assert.equal(again[4].line, 'The turn ended with an error.', 'a failed run says why');

// Days, by the calendar.
const at = (h, day = 24) => new Date(2026, 11, day, h).getTime();
assert.deepEqual([4, 5, 11, 12, 16, 17, 23].map((h) => greeting(at(h))),
  ['Good evening', 'Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening']);
assert.deepEqual([24, 23, 25, 17].map((d) => dayName(at(1, d), at(23))), ['Today', 'Yesterday', 'Tomorrow', 'Thu 17 Dec']);
const days = byDay([{ id: 1, at: at(20) }, { id: 2, at: at(1) }, { id: 3, at: at(23, 23) }], at(21));
assert.deepEqual(days.map((g) => [g.label, g.items.map((x) => x.id)]), [['Today', [1, 2]], ['Yesterday', [3]]]);

const ahead = daysAhead({
  now: at(10),
  routines: [
    { id: 'r1', name: 'Bills', teammate: 'ada', on: true, skips: [new Date(at(9, 25)).toISOString()] },
    { id: 'r2', name: 'Off', teammate: 'dex', on: false },
  ],
  week: [
    { routine: 'r1', at: at(9, 25) }, { routine: 'r1', at: at(9) }, { routine: 'r1', at: at(12) }, { routine: 'r1', at: at(6) },
    { routine: 'r2', at: at(8) }, { routine: 'r2', at: at(13) }, { routine: 'gone', at: at(13) },
  ],
  runs: [
    { id: 'x', routine: 'r1', due: new Date(at(9)).toISOString(), state: 'done' },
    { id: 'y', routine: 'r2', due: new Date(at(8)).toISOString(), state: 'failed' },
  ],
}, 7);
assert.equal(ahead.length, 7);
assert.equal(ahead[0].start, dayStart(at(10)));
assert.deepEqual(ahead[0].runs.map((r) => [r.routine, r.run?.state || null]), [['r2', 'failed'], ['r1', 'done'], ['r1', null]],
  'today: what ran with how it went and what is left, not a time gone by with no run, nor more from a routine that is off');
assert.deepEqual(ahead[1].runs.map((r) => r.skipped), [true], 'a skipped run says so');
assert.deepEqual(daysAhead(null), []);

// Routines that went wrong.
const run = (id, routine, state, hoursAgo, more) => ({ id, routine, state, due: new Date(NOW - hoursAgo * H).toISOString(), at: NOW - hoursAgo * H, ...more });
const wrong = (more = {}) => troubles({
  now: NOW,
  routines: [
    { id: 'miss', name: 'Bills', teammate: 'ada', on: true },
    { id: 'fail', name: 'Sweep', teammate: 'dex', on: true },
    { id: 'fine', name: 'Notes', teammate: 'dex', on: true },
    { id: 'off', name: 'Turned off', teammate: 'dex', on: false },
    { id: 'three', name: 'Gave up', teammate: 'dex', on: false, failStreak: 3 },
    { id: 'old', name: 'Long ago', teammate: 'dex', on: true },
  ],
  runs: [
    run('m1', 'miss', 'missed', 2), run('m2', 'miss', 'missed', 26), run('m3', 'miss', 'done', 50),
    run('f1', 'fail', 'failed', 1, { why: 'No model' }), run('f0', 'fail', 'skipped', 0.5),
    run('ok2', 'fine', 'failed', 9), { id: 'ok1', routine: 'fine', state: 'running', due: null, startedAt: NOW - H },
    run('o1', 'off', 'failed', 3), run('t1', 'three', 'failed', 4), run('t2', 'three', 'failed', 28), run('t3', 'three', 'failed', 52),
    run('l1', 'old', 'missed', 24 * 9),
  ],
  ...more,
});
assert.deepEqual(wrong().map((x) => [x.run.id, x.kind, x.count, x.off]), [['f1', 'failed', 1, false], ['m1', 'missed', 2, false], ['t1', 'failed', 3, true]],
  'the newest run of each routine, gone once it was run again, was turned off by hand or is a week old');
assert.deepEqual(wrong({ dismissed: ['f1'] }).map((x) => x.run.id), ['m1', 't1'], 'one put away stays away');

console.log('home-check: all passed');
