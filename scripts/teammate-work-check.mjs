/* What a teammate's chat says it is doing while it works: the word beside its
   bot and the lines under it, under plain node. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { activityOf } = await import('../src/renderer/ui/lib/messenger.js');
const { turnSteps } = await import('../src/renderer/ui/lib/work-progress.js');

let n = 0;
const call = (name, input = {}, state = 'output-available') => ({ id: `t${++n}`, kind: 'tool', name, input, state });
const browser = (tool, input, state) => call(`mcp__preview__browser_${tool}`, input, state);
const user = (text) => ({ id: `u${++n}`, kind: 'user', text });
const LIVE = 'input-available';
const word = (item, opts) => activityOf([user('go'), item], opts);

// The word is the step, not a bare "working".
assert.equal(word(browser('click', {}, LIVE)), 'clicking…');
assert.equal(word(browser('navigate', { url: 'https://example.com/a' }, LIVE)), 'opening example.com…');
assert.equal(word(browser('batch', { actions: [{ tool: 'fill' }] }, LIVE), { browserTool: 'waitFor' }), 'waiting…', 'a batch says the step it is on');
assert.equal(word(browser('batch', {}, LIVE)), 'using the browser…');
assert.equal(word(call('mcp__preview__vault_fill', {}, LIVE)), 'using the vault…');
assert.equal(word(call('ToolSearch', {}, LIVE)), 'getting its tools ready…');
assert.equal(word(call('mcp__claude_ai_Figma__use_figma', {}, LIVE)), 'using Figma…');
assert.equal(word(call('mcp__conn__something_new', {}, LIVE)), 'working…');

// The lines are this turn's, a run of browser steps in one.
const steps = turnSteps([
  user('first'), call('Bash', { command: 'ls' }),
  user('second'), call('Read', { file_path: '/a/one.md' }), browser('navigate', { url: 'https://example.com' }), browser('fill', {}, LIVE),
]);
assert.deepEqual(steps.map((s) => [s.text, s.running]), [['read one.md', false], ['opened a page, typing', true]]);
assert.deepEqual(turnSteps([user('only')]), []);
assert.equal(turnSteps([user('x'), browser('click', {}, 'output-error')])[0].failed, true);

console.log('teammate-work-check: ok');
