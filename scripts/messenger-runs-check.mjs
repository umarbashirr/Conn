/* How the person's messages group in a teammate's messenger, under plain
   node: messages sent within five minutes of each other form one run, and
   anything else between them, a gap, or a missing send time ends it. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { messengerRows } = await import('../src/renderer/ui/lib/messenger.js');

const MIN = 60_000;
const t0 = Date.UTC(2026, 11, 21, 9, 0);
const user = (id, at) => ({ id, kind: 'user', text: id, ...(at !== undefined && { sentAt: at }) });
const reply = (id) => ({ id, kind: 'assistant', text: `re ${id}` });
const runs = (items, opts) => messengerRows(items, opts).rows.filter((r) => r.kind === 'person').map((r) => r.run);

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`PASS ${name}`); };

check('a message on its own is solo', () => {
  assert.deepEqual(runs([user('a', t0)]), ['solo']);
});

check('three quick messages are one run', () => {
  assert.deepEqual(runs([user('a', t0), user('b', t0 + MIN), user('c', t0 + 2 * MIN)]), ['first', 'middle', 'last']);
});

check('a gap over five minutes splits the run', () => {
  assert.deepEqual(runs([user('a', t0), user('b', t0 + MIN), user('c', t0 + 7 * MIN)]), ['first', 'last', 'solo']);
  assert.deepEqual(runs([user('a', t0), user('b', t0 + 5 * MIN)]), ['first', 'last'], 'five minutes exactly still joins');
});

check('the teammate replying ends the run', () => {
  assert.deepEqual(runs([user('a', t0), reply('r'), user('b', t0 + MIN), user('c', t0 + 2 * MIN)]), ['solo', 'first', 'last']);
});

check('a turn\'s Memory row does not end the run', () => {
  const items = [user('a', t0), user('b', t0 + MIN), user('c', t0 + 2 * MIN)];
  const memTurns = new Map(items.map((it) => [it.id, { id: it.id, tools: [], ids: new Set([it.id]) }]));
  const rows = messengerRows(items, { memTurns }).rows;
  assert.equal(rows.filter((r) => r.kind === 'memory').length, 3);
  assert.deepEqual(rows.filter((r) => r.kind === 'person').map((r) => r.run), ['first', 'middle', 'last']);
});

check('a message with no send time never joins', () => {
  assert.deepEqual(runs([user('a', t0), user('b'), user('c', t0 + MIN)]), ['solo', 'solo', 'solo']);
});

check('rows other than the person\'s carry no run', () => {
  const rows = messengerRows([user('a', t0), reply('r')]).rows;
  assert.equal(rows.find((r) => r.kind === 'bot').run, undefined);
});

console.log(`\n${passed} passed`);
