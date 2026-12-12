/* A teammate chooses the model and mode its project work runs on, within what
   the person set: a model the project's agent lists, and a mode no freer than
   the one the work would run in anyway. Bypass is never the bot's to ask for. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createDelegations } = require('../src/main/delegations.js');
const W = require('../src/shared/work-tool.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-work-run-'));
const failures = [];
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
}

const MODELS = [
  { value: 'default', displayName: 'Default (Opus 5.5)', provider: 'claude' },
  { value: 'opus', displayName: 'Opus 5.5', resolved: 'claude-opus-5-5', provider: 'claude' },
  { value: 'sonnet', displayName: 'Sonnet 5.5', resolved: 'claude-sonnet-5-5', provider: 'claude' },
  { value: 'haiku', displayName: 'Haiku 5.5', resolved: 'claude-haiku-5-5', provider: 'claude' },
  { value: 'gpt-6.2', displayName: 'GPT-6.2', provider: 'codex' },
];

/* One teammate with three projects: one as the teammate runs, one the person
   set to Plan on Haiku, one the person moved to codex in Full bypass. */
function setup({ chatMode = 'ask' } = {}) {
  const sent = [];
  const mate = {
    id: 'tm_ada0001', name: 'Ada', provider: 'claude', model: 'opus', mode: 'ask',
    projects: [
      { dir: '/p/shop', name: 'shop' },
      { dir: '/p/docs', name: 'docs', model: 'haiku', mode: 'plan' },
      { dir: '/p/api', name: 'api', provider: 'codex', mode: 'bypass' },
    ],
  };
  let n = 0;
  const d = createDelegations({
    file: path.join(tmp, `delegations-${Math.random().toString(16).slice(2)}.json`),
    teammates: { get: () => mate, list: () => [mate] },
    teammateOf: () => mate,
    projectsOf: (m) => m.projects,
    modeOf: () => chatMode,
    models: () => MODELS,
    labelOf: (id) => ({ claude: 'Claude', codex: 'Codex' }[id] || id),
    isDir: () => true,
    relay: { forward: async (p) => { sent.push(p); n += 1; return { ok: true, chat: `chat-${n}`, session: `s-${n}` }; } },
  });
  const start = (args) => d.start({ chat: 'ada-chat', args: { task: 'Do the thing.', ...args } });
  return { d, sent, start };
}

await check('left out, the work runs as the person set it up', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0].model, 'opus');
  assert.equal(sent[0].mode, 'ask');
});

await check('a model named as the agent lists it runs the work', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'Sonnet 5.5' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, 'sonnet', 'the bot asked for Sonnet 5.5');
  assert.match(res.text, /Sonnet 5\.5/, 'the bot is told what it runs on');
});

await check('a model is matched by the id its alias resolves to', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'claude-haiku-5-5' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, 'haiku');
});

await check('"default" runs the agent\'s own default', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'default' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, '');
});

await check('a model the agent does not list is refused with the ones it has', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'gpt-6.2' });
  assert.equal(res.isError, true);
  assert.ok(W.isRefusal(res.text), res.text);
  assert.match(res.text, /sonnet \(Sonnet 5\.5\)/);
  assert.equal(sent.length, 0);
});

await check('the model is checked against the project\'s own agent', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'api', model: 'gpt-6.2' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.provider, 'codex');
  assert.equal(sent[0]?.model, 'gpt-6.2');
});

await check('a lower mode is taken', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', mode: 'plan' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.mode, 'plan', 'the bot asked for plan');
  assert.match(res.text, /plan mode/);
});

await check('a mode freer than the person set is refused', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', mode: 'auto' });
  assert.equal(res.isError, true);
  assert.ok(W.isRefusal(res.text), res.text);
  assert.match(res.text, /ask mode at most/);
  assert.equal(sent.length, 0);
  const docs = await start({ project: 'docs', mode: 'ask' });
  assert.equal(docs.isError, true, 'docs is set to plan');
});

await check('bypass is never the bot\'s to ask for, even where the project runs in it', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'api', mode: 'bypass' });
  assert.equal(res.isError, true);
  assert.match(res.text, /mode is one of plan, ask, auto/);
  const lower = await start({ project: 'api', mode: 'auto' });
  assert.ok(!lower.isError, lower.text);
  assert.equal(sent[0]?.mode, 'auto', 'a bypass project can be lowered');
});

await check('a follow-up keeps the model and mode its work started with', async () => {
  const { sent, start } = setup();
  const first = await start({ project: 'shop', mode: 'plan' });
  const id = W.idOf(first.text);
  assert.ok(id, first.text);
  const res = await start({ work: id, model: 'haiku' });
  assert.equal(res.isError, true);
  assert.match(res.text, /^Not sent: /);
  const plain = await start({ work: id });
  assert.ok(!plain.isError, plain.text);
  assert.equal(sent.length, 2);
});

await check('the tool offers model and mode, and bypass is not among the modes', () => {
  const z = require('zod');
  const shape = W.schema(W.START, z.z || z);
  assert.ok(shape.model && shape.mode, 'start_project_work takes model and mode');
  assert.deepEqual([...shape.mode.unwrap().options], ['plan', 'ask', 'auto']);
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
