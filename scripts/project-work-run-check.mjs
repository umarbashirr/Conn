/* A teammate chooses the agent, model and mode its project work runs on: an
   installed agent, a model that agent lists, and a mode. One freer than its
   chat or than the person set the project to takes a card, whoever set the
   turn going, and a routine, with nobody there to answer, is refused it. */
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
const AGENTS = [
  { id: 'claude', installed: true }, { id: 'codex', installed: true }, { id: 'cursor', installed: false },
];

function setup({ chatMode = 'ask', origin = null, say = true, modes = {}, settings } = {}) {
  const sent = [];
  const cards = [];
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
    modeOf: (chat) => modes[chat] || (chat === 'ada-chat' ? chatMode : sent.at(-1)?.mode),
    models: () => MODELS,
    labelOf: (id) => ({ claude: 'Claude', codex: 'Codex', cursor: 'Cursor' }[id] || id),
    agents: () => AGENTS,
    originOf: () => origin,
    confirm: async (card) => { cards.push(card); return say; },
    isDir: () => true,
    ...(settings && { settings: () => settings }),
    relay: { forward: async (p) => { sent.push(p); n += 1; return { ok: true, chat: p.chat || `chat-${n}`, session: `s-${n}` }; } },
  });
  const start = (args) => d.start({ chat: 'ada-chat', args: { task: 'Do the thing.', ...args } });
  return { d, sent, start, mate, cards };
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

await check('a mode freer than the chat or the project is the person\'s to allow, whoever set the turn going', async () => {
  for (const origin of [null, { chain: 'c1', depth: 0, request: null }, { request: 'q1', chain: 'c1', depth: 1 }]) {
    for (const [args, chatMode, mode] of [
      [{ project: 'shop', mode: 'auto' }, 'ask', 'auto'], [{ project: 'shop', mode: 'bypass' }, 'ask', 'bypass'], [{ project: 'shop', mode: 'bypass' }, 'auto', 'bypass'],
      [{ project: 'api' }, 'ask', 'bypass'], [{ project: 'docs', mode: 'auto' }, 'bypass', 'auto'],
    ]) {
      const no = setup({ origin, chatMode, say: false });
      const res = await no.start(args);
      assert.equal(no.cards.length, 1, `${JSON.stringify(args)} from ${chatMode} showed no card`);
      assert.deepEqual([no.cards[0].chat, no.cards[0].mode, no.cards[0].project, no.cards[0].task], ['ada-chat', mode, args.project, 'Do the thing.']);
      assert.equal(res.isError, true);
      assert.match(res.text, /^Not started: the person did not allow/);
      assert.equal(no.sent.length, 0);
      assert.match(no.d.status({ chat: 'ada-chat' }).text, /no open or recent/, 'nothing is left waiting to start');
      const yes = setup({ origin, chatMode });
      assert.ok(!(await yes.start(args)).isError);
      assert.equal(yes.sent[0]?.mode, mode);
    }
  }
});

await check('work no freer than its chat and its project shows no card', async () => {
  for (const [args, chatMode] of [[{ project: 'shop' }, 'ask'], [{ project: 'shop' }, 'bypass'], [{ project: 'shop', mode: 'auto' }, 'auto'], [{ project: 'docs' }, 'ask'], [{ project: 'api', mode: 'ask' }, 'ask'], [{ project: 'api' }, 'bypass']]) {
    const { sent, start, cards } = setup({ chatMode, say: false });
    const res = await start(args);
    assert.ok(!res.isError, res.text);
    assert.equal(cards.length, 0, JSON.stringify(args));
    assert.equal(sent.length, 1);
  }
});

await check('a routine is refused a freer mode with a reason, and runs in its chat\'s mode when it names none', async () => {
  const { sent, start, cards } = setup({ origin: { routine: 'r1' } });
  for (const args of [{ project: 'docs', mode: 'ask' }, { project: 'shop', mode: 'bypass' }, { project: 'api', mode: 'auto' }]) {
    const res = await start(args);
    assert.equal(res.isError, true, JSON.stringify(args));
    assert.match(res.text, /nobody is here to allow it/);
  }
  assert.ok(!(await start({ project: 'api' })).isError);
  assert.equal(sent[0]?.mode, 'ask', 'the project is set to Full bypass, the chat to Ask');
  assert.ok(!(await start({ project: 'shop', mode: 'plan' })).isError);
  assert.equal(cards.length, 0);
});

await check('a follow-up to a session freer than the chat asks too, in the mode it runs in now', async () => {
  const modes = {};
  const { sent, start, cards } = setup({ modes });
  const id = W.idOf((await start({ project: 'shop' })).text);
  assert.ok(!(await start({ work: id, task: 'And this.' })).isError);
  assert.equal(cards.length, 0, 'an Ask session from an Ask chat');
  modes['chat-1'] = 'bypass';
  await start({ work: id, task: 'And that.' });
  assert.deepEqual(cards.map((c) => [c.mode, c.task]), [['bypass', 'And that.']]);
  assert.equal(sent.length, 3);
  const no = setup({ modes: { 'chat-1': 'auto' }, say: false });
  const mine = W.idOf((await no.start({ project: 'shop' })).text);
  assert.match((await no.start({ work: mine })).text, /^Not sent: the person did not allow Auto/);
  assert.equal(no.sent.length, 1);
});

await check('an installed agent runs the work, its model checked against that agent', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', agent: 'Codex', model: 'gpt-6.2', mode: 'auto' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0].provider, 'codex');
  assert.equal(sent[0].model, 'gpt-6.2');
  assert.match(res.text, /Codex, GPT-6\.2, auto mode/);
  const wrong = await start({ project: 'shop', agent: 'codex', model: 'sonnet' });
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /Codex has no model "sonnet"/);
  const bare = await start({ project: 'shop', agent: 'codex' });
  assert.ok(!bare.isError, bare.text);
  assert.equal(sent[1].model, '', 'another agent starts on its own default, not opus');
});

await check('an agent that is unknown or not installed is refused', async () => {
  const { sent, start } = setup();
  assert.match((await start({ project: 'shop', agent: 'nope' })).text, /no agent "nope"\. Installed: claude, codex/);
  assert.match((await start({ project: 'shop', agent: 'cursor' })).text, /Cursor is not installed/);
  assert.equal(sent.length, 0);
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

await check('the effort asked for is the one the work runs at', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'opus', effort: 'high' });
  assert.equal(sent[0].effort, 'high', res.text);
  assert.match(res.text, /high effort/);
  assert.match((await start({ project: 'shop', effort: 'huge' })).text, /^Not started: effort is one of low/);
});

await check('the tool offers agent, model and every mode', () => {
  const z = require('zod');
  const shape = W.schema(W.START, z.z || z);
  assert.ok(shape.agent && shape.model && shape.mode, 'start_project_work takes agent, model and mode');
  assert.deepEqual([...shape.mode.unwrap().options], ['plan', 'ask', 'auto', 'bypass']);
});

await check('as Conn comes, a teammate starts as much work as it is asked to, all at once', async () => {
  const { DEFAULTS } = require('../src/main/settings.js');
  const { sent, start } = setup({ settings: DEFAULTS.work });
  for (let i = 0; i < 60; i += 1) {
    const res = await start({ project: 'shop', title: `Piece ${i}` });
    assert.match(res.text, /^Started in shop/, `piece ${i}: ${res.text}`);
  }
  assert.equal(sent.length, 60);
});

await check('a limit the person set still holds', async () => {
  const one = setup({ settings: { on: true, atOnce: 1, hourly: 0 } });
  assert.match((await one.start({ project: 'shop' })).text, /^Started/);
  assert.match((await one.start({ project: 'shop' })).text, /^Queued/);
  assert.equal(one.sent.length, 1);
  const two = setup({ settings: { on: true, atOnce: 0, hourly: 2 } });
  await two.start({ project: 'shop' });
  await two.start({ project: 'shop' });
  assert.match((await two.start({ project: 'shop' })).text, /you have started 2 pieces of work this hour/);
});

await check('the old numbers every settings file holds are dropped, and a stricter one is kept', () => {
  const { Settings } = require('../src/main/settings.js');
  const read = (work) => {
    const file = path.join(tmp, `settings-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify({ work }));
    return new Settings(file).get('work');
  };
  assert.deepEqual(read({ on: true, perBot: 2, perHour: 10 }), { on: true, atOnce: 0, hourly: 0 });
  assert.deepEqual(read({ on: true, perBot: 4, perHour: 50 }), { on: true, atOnce: 0, hourly: 0 });
  assert.deepEqual(read({ on: true, perBot: 1, perHour: 3 }), { on: true, atOnce: 1, hourly: 3 });
  assert.deepEqual(read({ on: true, perBot: 2, perHour: 0 }), { on: false, atOnce: 0, hourly: 0 }, '0 an hour meant none may start');
  assert.deepEqual(read({ on: true, atOnce: 0, hourly: 0, perBot: 1, perHour: 0 }), { on: true, atOnce: 0, hourly: 0 }, 'the new keys win');
});

await check('a lead adds as many teammates as the person asks for', async () => {
  const { createHire } = require('../src/main/hire.js');
  const team = [];
  const hire = createHire({
    teammates: { list: () => team, create: (t) => { const made = { ...t, id: `tm_${String(team.length).padStart(8, '0')}` }; team.push(made); return made; } },
    agents: () => AGENTS, models: () => MODELS, labelOf: (id) => id, ownFolder: (name) => path.join(tmp, name),
  });
  const mate = { id: 'tm_lead0001', lead: true, provider: 'claude' };
  for (let i = 0; i < 30; i += 1) assert.ok(!(await hire.call({ mate, args: { name: `Bot ${i}` } })).isError, `teammate ${i}`);
  assert.equal(team.length, 30);
  assert.ok((await hire.call({ mate, origin: 'routine', args: { name: 'No' } })).isError, 'still only on the person\'s word');
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
