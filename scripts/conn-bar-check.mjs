/* The Conn bar's state machine (docs/plans/desktop/plan.md D2) as a table:
   each row is a run of events from the start and where the bar ends up.

     node scripts/conn-bar-check.mjs */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { initial, step, shown, PEEK_MS, LINGER_MS } = await import('../src/renderer/ui/desktop/bar-state.js');

const need = (id, at = 1) => ({ id, kind: 'permission', title: `need ${id}`, at });
const done = (chat, at) => ({ chat, at, line: `reply ${chat}` });
const work = (chat, step) => ({ chat, step, at: 1 });
const team = ({ needs = [], replies = [], working = [] } = {}) => ({ needs, done: replies, working });
const T = (t, now = 0) => ({ type: 'team', team: t, now });

// Where the bar is, said short: "peek need:p1", "open reply:c1@5", "hidden".
const where = (s) => (s.focus ? `${s.mode} ${s.focus.kind}:${s.focus.id}` : s.mode);

const ROWS = [
  ['nothing going on stays hidden', [T(team())], 'hidden'],
  ['nothing going on, show when idle: the mark', [T(team())], 'idle', { idle: true }],
  ['a need on the first view peeks', [T(team({ needs: [need('p1')] }))], 'peek need:p1'],
  ['a reply already there on the first view does not peek', [T(team({ replies: [done('c1', 5)] }))], 'hidden'],
  ['a chat already working on the first view shows', [T(team({ replies: [done('c1', 5)], working: [work('c2', 'Thinking')] }))], 'peek step:c2'],
  ['a new need peeks', [T(team()), T(team({ needs: [need('p1')] }))], 'peek need:p1'],
  ['a need stays: time does not hide it', [T(team()), T(team({ needs: [need('p1')] })), { type: 'tick', now: 10 ** 9 }], 'peek need:p1'],
  ['clicking a need opens its card', [T(team()), T(team({ needs: [need('p1')] })), { type: 'expand' }], 'open need:p1'],
  ['an answered need: the bar hides', [T(team()), T(team({ needs: [need('p1')] })), { type: 'expand' }, T(team())], 'hidden'],
  ['an answered need with another waiting: that one peeks',
    [T(team()), T(team({ needs: [need('p1'), need('p2')] })), { type: 'expand' }, T(team({ needs: [need('p2')] }))], 'peek need:p2'],
  ['closing the card goes back to the peek', [T(team()), T(team({ needs: [need('p1')] })), { type: 'expand' }, { type: 'collapse' }], 'peek need:p1'],
  ['needs first: a second need does not take the bar', [T(team()), T(team({ needs: [need('p1')] })), T(team({ needs: [need('p1'), need('p2')] }))], 'peek need:p1'],
  ['next walks the needs', [T(team()), T(team({ needs: [need('p1'), need('p2')] })), { type: 'next' }], 'peek need:p2'],
  ['next wraps round', [T(team()), T(team({ needs: [need('p1'), need('p2')] })), { type: 'next' }, { type: 'next' }], 'peek need:p1'],
  ['needs first: a reply does not take the bar', [T(team()), T(team({ needs: [need('p1')] })), T(team({ needs: [need('p1')], replies: [done('c1', 5)] }))], 'peek need:p1'],
  ['needs first: a need takes the bar from a reply', [T(team()), T(team({ replies: [done('c1', 5)] })), T(team({ needs: [need('p1')], replies: [done('c1', 5)] }))], 'peek need:p1'],
  ['an open card is not swapped out for a new need',
    [T(team()), T(team({ needs: [need('p1')] })), { type: 'expand' }, T(team({ needs: [need('p1'), need('p2')] }))], 'open need:p1'],
  ['an open reply is not swapped out for a need; the need shows after',
    [T(team()), T(team({ replies: [done('c1', 5)] })), { type: 'expand' }, T(team({ needs: [need('p1')], replies: [done('c1', 5)] })), { type: 'collapse' }], 'peek need:p1'],
  ['a reply peeks', [T(team()), T(team({ replies: [done('c1', 5)] }), 100)], 'peek reply:c1@5'],
  ['a reply hides after its peek', [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'tick', now: 100 + PEEK_MS.reply }], 'hidden'],
  ['a reply is still up just before', [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'tick', now: 99 + PEEK_MS.reply }], 'peek reply:c1@5'],
  ['a reply hides to the mark when idle shows', [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'tick', now: 100 + PEEK_MS.reply }], 'idle', { idle: true }],
  ['the pointer on a reply keeps it', [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'hold' }, { type: 'tick', now: 10 ** 9 }], 'peek reply:c1@5'],
  ['the pointer leaving: it lingers, then hides',
    [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'hold' }, { type: 'release', now: 50000 }, { type: 'tick', now: 50000 + LINGER_MS - 1 }], 'peek reply:c1@5'],
  ['... and then hides',
    [T(team()), T(team({ replies: [done('c1', 5)] }), 100), { type: 'hold' }, { type: 'release', now: 50000 }, { type: 'tick', now: 50000 + LINGER_MS }], 'hidden'],
  ['Reply opens a reply', [T(team()), T(team({ replies: [done('c1', 5)] })), { type: 'expand' }], 'open reply:c1@5'],
  ['an open reply does not time out', [T(team()), T(team({ replies: [done('c1', 5)] })), { type: 'expand' }, { type: 'tick', now: 10 ** 9 }], 'open reply:c1@5'],
  ['closing a reply rests the bar', [T(team()), T(team({ replies: [done('c1', 5)] })), { type: 'expand' }, { type: 'collapse' }], 'hidden'],
  ['a reply put away rests the bar', [T(team()), T(team({ replies: [done('c1', 5)] })), { type: 'dismiss' }], 'hidden'],
  ['a need cannot be put away from the peek', [T(team()), T(team({ needs: [need('p1')] })), { type: 'dismiss' }], 'peek need:p1'],
  ['a newer reply replaces a peeking one', [T(team()), T(team({ replies: [done('c1', 5)] })), T(team({ replies: [done('c2', 9), done('c1', 5)] }))], 'peek reply:c2@9'],
  ['a turn starting shows its step', [T(team()), T(team({ working: [work('c1', 'Thinking')] }), 100)], 'peek step:c1'],
  ['a step stays while its turn runs', [T(team()), T(team({ working: [work('c1', 'Thinking')] }), 100), { type: 'tick', now: 10 ** 9 }], 'peek step:c1'],
  ['a new step keeps the chat on the bar', [T(team()), T(team({ working: [work('c1', 'Thinking')] }), 100), { type: 'tick', now: 10 ** 9 }, T(team({ working: [work('c1', 'Running npm test')] }), 200000)], 'peek step:c1'],
  ['another chat working does not take the bar', [T(team()), T(team({ working: [work('c1', 'Thinking')] })), T(team({ working: [work('c1', 'Thinking'), work('c2', 'Reading a.js')] }))], 'peek step:c1'],
  ['when its turn ends the bar moves to a chat still working',
    [T(team()), T(team({ working: [work('c1', 'Thinking'), work('c2', 'Thinking')] })), T(team({ working: [work('c2', 'Thinking')] }))], 'peek step:c2'],
  ['a reply over a working chat rests back on it',
    [T(team()), T(team({ working: [work('c1', 'Thinking')] })), T(team({ working: [work('c1', 'Thinking')], replies: [done('c2', 5)] }), 100), { type: 'tick', now: 100 + PEEK_MS.reply }], 'peek step:c1'],
  ['a need takes the bar from a step, which comes back once it is answered',
    [T(team()), T(team({ working: [work('c1', 'Thinking')] })), T(team({ working: [work('c1', 'Thinking')], needs: [need('p1')] })), T(team({ working: [work('c1', 'Thinking')] }))], 'peek step:c1'],
  ['a step does not cut a reply short', [T(team()), T(team({ replies: [done('c1', 5)] })), T(team({ replies: [done('c1', 5)], working: [work('c2', 'Thinking')] }))], 'peek reply:c1@5'],
  ['a reply takes the bar from a step', [T(team()), T(team({ working: [work('c1', 'Thinking')] })), T(team({ replies: [done('c1', 5)] }))], 'peek reply:c1@5'],
  ['a step whose turn ended rests the bar', [T(team()), T(team({ working: [work('c1', 'Thinking')] })), T(team())], 'hidden'],
  ['a step cannot be opened', [T(team()), T(team({ working: [work('c1', 'Thinking')] })), { type: 'expand' }], 'peek step:c1'],
  ['turning idle on shows the mark', [T(team()), { type: 'idle' }], 'idle', { idle: true }],
];

let passed = 0;
for (const [label, events, want, opts = {}] of ROWS) {
  let s = initial;
  for (const e of events) s = step(s, e, opts);
  assert.equal(where(s), want, label);
  passed++;
}
console.log(`PASS the state machine: ${passed} rows`);

{
  let s = initial;
  const t = team({ needs: [need('p1'), need('p2'), need('p3')] });
  s = step(s, T(t));
  const v = shown(s, t);
  assert.equal(v.kind, 'need');
  assert.equal(v.row.id, 'p1');
  assert.equal(v.more, 2, 'needs first, then a count');
  const r = team({ needs: [need('p1')], replies: [done('c1', 5)] });
  assert.equal(shown(step(step(initial, T(team())), T(r)), r).more, 0);
  // The view moved on before the state did: nothing half-drawn.
  assert.deepEqual(shown({ ...s, focus: { kind: 'need', id: 'gone' } }, t), { mode: 'hidden', kind: null, row: null, more: 0, others: 0 });
  const w = team({ needs: [need('p1')], working: [work('c1', 'Thinking')] });
  const sw = { ...initial, mode: 'peek', focus: { kind: 'step', id: 'c1' }, needs: ['p1'] };
  assert.equal(shown(sw, w).more, 1, 'a step peek still says a need waits');
  const two = team({ working: [work('c1', 'Thinking'), work('c2', 'Thinking')] });
  assert.equal(shown(step(initial, T(two)), two).others, 1, 'a step counts the other chats working');
  console.log('PASS shown(): the row, needs first then a count');
}

console.log('\nall conn bar checks passed');
