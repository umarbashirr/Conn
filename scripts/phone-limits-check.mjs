// What a phone's message and answer may do on the computer
// (src/main/phone-limits.js).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createModeLimit } = require('../src/main/phone-limits.js');
let passed = 0;
const pass = (what) => { passed += 1; console.log(`PASS ${what}`); };

// ---- Modes ------------------------------------------------------------------
const modes = new Map([['desk', 'bypass'], ['busy', 'bypass'], ['plan', 'plan'], ['ask', 'ask'], ['auto', 'auto']]);
const told = [];
const limit = createModeLimit({
  modeOf: (chat) => modes.get(chat),
  isBusy: (chat) => chat === 'busy',
  setMode: async (chat, mode) => { modes.set(chat, mode); },
  tell: (chat, text) => told.push({ chat, text }),
});
for (const chat of ['plan', 'ask', 'auto']) assert.equal(await limit(chat), null);
assert.deepEqual([modes.get('plan'), modes.get('ask'), modes.get('auto'), told.length], ['plan', 'ask', 'auto', 0]);
assert.equal(await limit('desk'), null);
assert.equal(modes.get('desk'), 'auto');
assert.equal(told.length, 1);
assert.match(told[0].text, /Full bypass.*Auto/s);
assert.equal(await limit('desk'), null);
assert.equal(told.length, 1, 'said once');
pass('a chat in Full bypass goes on in Auto, and the phone is told why');
assert.match((await limit('busy')).error, /Full bypass/);
assert.equal(modes.get('busy'), 'bypass', 'work the computer started is left as it was');
pass('a turn already running in Full bypass takes nothing from the phone');
console.log(`${passed} checks passed`);
