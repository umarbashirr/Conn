/* How a reply being written is paced, under plain node: every character is
   shown in the end, a burst lands in a few steps, an emoji is never cut in
   half, and a costly message is drawn less often. And how long a turn took, in
   words. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { appendLive, endLive, liveText, nextCut, stepAfter } = await import('../src/renderer/ui/lib/live-text.js');
const { spell } = await import('../src/renderer/ui/lib/clock.js');

const steps = (text) => {
  const cuts = [];
  for (let at = 0; at < text.length;) {
    const next = nextCut(text, at);
    assert.ok(next > at, 'each step shows more');
    cuts.push(next);
    at = next;
  }
  return cuts;
};
const burst = steps('x'.repeat(2000));
assert.equal(burst.at(-1), 2000, 'the whole text is shown');
assert.ok(burst.length < 40, `a burst lands in about a second (${burst.length} steps)`);
assert.equal(nextCut('ab', 0), 2, 'a trickle shows at once');
assert.equal(nextCut('abc', 3), 3, 'nothing waiting');

const faces = '\u{1F600}'.repeat(50);
for (const cut of steps(faces)) assert.ok(cut % 2 === 0, `no emoji is cut in half (${cut})`);

assert.equal(stepAfter(1), 32, 'a cheap message flows');
assert.equal(stepAfter(20), 80, 'a costly one is drawn less often');
assert.equal(stepAfter(1000), 250, 'but still a few times a second');

appendLive('a', 'one ');
appendLive('a', 'two');
appendLive('b', 'other');
assert.equal(liveText('a'), 'one two');
endLive('a');
assert.equal(liveText('a'), undefined, 'gone once the block ended');
assert.equal(liveText('b'), 'other', 'and only that one');

for (const [ms, words] of [[900, '0.9s'], [1000, '1s'], [9949, '9.9s'], [42000, '42s'], [60000, '1m'], [74000, '1m 14s'], [3600000, '1h'], [7500000, '2h 5m']]) {
  assert.equal(spell(ms), words);
}

console.log('all passed');
