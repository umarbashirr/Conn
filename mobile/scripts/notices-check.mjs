// What the phone tells the person about, from the team views it is sent.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { outputFiles } = await build({ entryPoints: [join(root, 'src/notices.ts')], bundle: true, format: 'esm', write: false });
const { newSeen, noticesOf } = await import(`data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`);

const mates = [{ id: 'tm1', name: 'Builder', provider: 'codex' }];
const need = (id, more) => ({ id, kind: 'permission', teammate: 'tm1', title: 'Wants to run npm test', ...more });
const ended = (at, more) => ({ chat: 'h:codex:1', session: '1', teammate: 'tm1', title: 'Cart', line: 'All 12 tests pass', failed: false, at, ...more });
const on = { done: true, first: false };
const titles = (told) => told.show.map((n) => `${n.title}: ${n.body}`);

{
  const seen = newSeen();
  const view = { teammates: mates, needs: [need('a')], done: [ended(1)] };
  assert.deepEqual(titles(noticesOf(view, seen, { done: true, first: true })), ['Builder needs you: Wants to run npm test'], 'an app that just started tells what waits, not what is over');
  assert.deepEqual(noticesOf(view, seen, on), { show: [], clear: [] }, 'nothing is told twice');
  const next = noticesOf({ teammates: mates, needs: [need('b', { teammate: null, title: 'Which colour?' })], done: [ended(2), ended(1)] }, seen, on);
  assert.deepEqual(titles(next), ['Conn needs you: Which colour?', 'Builder finished: All 12 tests pass']);
  assert.deepEqual(next.clear, ['need:a'], 'one answered on the computer goes away');
  assert.equal(next.show[0].row, null, 'a card is answered on Home');
  assert.deepEqual(next.show[1].row, { chat: 'h:codex:1', session: '1', provider: 'codex' });
}
{
  const seen = newSeen();
  noticesOf({ needs: [], done: [] }, seen, { done: false, first: true });
  assert.deepEqual(titles(noticesOf({ teammates: mates, done: [ended(3)] }, seen, { done: false, first: false })), [], 'finished chats can be off');
  assert.deepEqual(titles(noticesOf({ teammates: mates, done: [ended(4, { failed: true, line: 'You hit your limit' })] }, seen, { done: false, first: false })), ['Builder stopped: You hit your limit'], 'one that stopped is still told');
  const back = noticesOf({ done: [ended(4, { failed: true })], resumed: [{ chat: 'c9', title: 'Fix the cart', at: 5 }] }, seen, on);
  assert.deepEqual(titles(back), ['The usage limit reset: Fix the cart is carrying on.']);
  assert.deepEqual(titles(noticesOf({ needs: [need('failed:r1', { kind: 'routine', state: 'failed', title: 'Daily digest failed', text: 'No network' })] }, seen, on)), ['Daily digest failed: No network']);
}
{
  const explain = { lines: [{ text: 'Deletes the folder build.', kinds: ['delete'] }], summary: 'Deletes the folder build. There is 1 more step.', says: 'List the files' };
  const told = noticesOf({ teammates: mates, needs: [need('c', { explain }), need('d', { explain: { lines: 'x' } })] }, newSeen(), on);
  assert.deepEqual(titles(told), ['Builder needs you: Deletes the folder build. There is 1 more step.', 'Builder needs you: Wants to run npm test'],
    'a request says what it will do, in the computer\'s words and never the agent\'s, or its title from an older computer');
}
{
  const seen = newSeen();
  for (const odd of [{}, { needs: 'x', done: null, resumed: [null, 3], teammates: {} }, { needs: [{}], done: [{}] }]) {
    assert.doesNotThrow(() => noticesOf(odd, seen, { done: true, first: true }));
  }
}
console.log('notices: ok');
