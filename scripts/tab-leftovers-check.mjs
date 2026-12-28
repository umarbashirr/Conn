/* Which browser tabs are tidied away once an agent is done, and above all
   which never are: src/main/tab-leftovers.js, over every mix of the facts it is given.
   scripts/leftover-tabs-live.mjs drives the same rules in the app. */
import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fateOf } = require('../src/main/tab-leftovers.js');
const { createTabRouter } = require('../src/main/tab-router.js');

const FACTS = ['ended', 'person', 'front', 'driven', 'occupied', 'forgotten'];
let seen = 0;
for (const by of [null, 'main', 'task-1']) {
  for (let bits = 0; bits < 2 ** FACTS.length; bits++) {
    const tab = { by, ...Object.fromEntries(FACTS.map((f, i) => [f, !!(bits & (1 << i))])) };
    const fate = fateOf(tab);
    const said = JSON.stringify(tab);
    seen++;
    if (!by) assert.equal(fate, 'keep', `the person's own tab is left alone: ${said}`);
    if (tab.person) assert.equal(fate, 'keep', `a tab the person used is left alone: ${said}`);
    if (tab.front) assert.equal(fate, 'keep', `the tab in front of the person is left alone: ${said}`);
    if (tab.driven) assert.equal(fate, 'keep', `a page an agent is on, or left as its result, is left alone: ${said}`);
    if (tab.occupied) assert.equal(fate, 'keep', `a recording, a download or a sign-in is left to finish: ${said}`);
    if (fate === 'close') assert.ok(tab.forgotten || (by !== 'main' && tab.ended), `nothing closes before it is forgotten or its subagent is done: ${said}`);
  }
}
assert.equal(seen, 192);

const plain = { by: 'main', ended: false, person: false, front: false, driven: false, occupied: false, forgotten: false };
assert.equal(fateOf(plain), 'sleep', 'a tab the main thread moved on from gives its page back first');
assert.equal(fateOf({ ...plain, forgotten: true }), 'close', 'and is closed once nobody has gone near it');
assert.equal(fateOf({ ...plain, by: 'task-1', ended: true }), 'close', 'a finished subagent\'s tab goes at once');
assert.equal(fateOf({ ...plain, by: 'task-1' }), 'sleep', 'one still running loses no tab');

// Who the router says opened a tab, which is all the rule has to go on.
const opened = [];
const tabs = new Set();
const mint = (by) => { const t = `t${opened.push(by)}`; tabs.add(t); return t; };
const router = createTabRouter({
  has: (t) => tabs.has(t), ofChat: () => [...tabs], defaultTab: (_c, _chat, by) => mint(by), newTab: (_c, _chat, o) => mint(o.by), mateTab: () => null, isMateTab: () => true,
});
const main = { id: 'main:A', label: 'main', chat: 'A' };
const sub = { id: 'task-1', label: 'sub', chat: 'A', background: true };
const mate = { id: 'main:B', label: 'Ada', chat: 'B', mate: true };
router.tabFor(main, 'navigate', '/p', { pageChange: true });
router.open(main, '/p');
router.tabFor(sub, 'navigate', '/p', { pageChange: true });
const last = router.open(sub, '/p');
router.tabFor(mate, 'navigate', '/p', { pageChange: true });
assert.deepEqual(opened, ['main', 'main', 'task-1', 'task-1', 'main'], 'every tab an agent opens says which agent');
router.select(main, last);
assert.deepEqual(router.driversOf(last).sort(), ['main:A', 'task-1'], 'everyone on a tab is named');

console.log('tab-leftovers-check: all passed');
