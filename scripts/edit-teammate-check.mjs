/* The lead changes a teammate and gives it projects, each with its own agent,
   model, effort and mode: what is saved, what is refused, what the person is
   asked, and that every agent is offered the tool. */
// Run for a change to 'src/main/hire.js' or 'src/shared/hire-tool.js' (check.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';
const require = createRequire(import.meta.url);
const T = require('../src/shared/hire-tool.js');
const { createHire } = require('../src/main/hire.js');
const { Teammates } = require('../src/main/teammates.js');
const { decide } = require('../src/main/modes.js');
const acp = require('../src/main/providers/acp-session.js');
const { permPreview } = await import('../src/renderer/ui/lib/perm-preview.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-edit-mate-')));
const at = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const [shop, docs, api, api2] = [at('work', 'shop'), at('work', 'docs'), at('one', 'api'), at('two', 'api')];
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed += 1; console.error(`FAIL ${name}: ${e.message}`); }
}

const MODELS = [
  { value: 'default', displayName: 'Default', provider: 'claude' },
  { value: 'opus', displayName: 'Opus 5.5', resolved: 'claude-opus-5-5', provider: 'claude' },
  { value: 'sonnet', displayName: 'Sonnet 5.5', provider: 'claude' },
  { value: 'gpt-6.2', displayName: 'GPT-6.2', provider: 'codex' },
];
let n = 0;
function team({ mateMode = 'ask', projects = [], yes = true } = {}) {
  const teammates = new Teammates(path.join(tmp, `team-${n += 1}.json`));
  const lead = teammates.create({ name: 'Lead', dir: at('lead'), lead: true });
  const ada = teammates.create({ name: 'Ada', role: 'Builder', dir: at('ada'), model: 'opus', effort: 'low', mode: mateMode, instructions: 'You build.', projects });
  const cards = [];
  const hire = createHire({
    teammates,
    agents: () => [{ id: 'claude', installed: true }, { id: 'codex', installed: true }, { id: 'grok', installed: false }],
    models: () => MODELS,
    labelOf: (id) => ({ claude: 'Claude', codex: 'Codex', grok: 'Grok' }[id] || id),
    ownFolder: (name) => at('own', name),
    folders: () => [shop, docs, api, api2],
    confirm: async (c) => { cards.push(c); return yes; },
  });
  const run = (tool) => (args, more = {}) => hire.call({ tool, mate: teammates.get(lead.id), args, ...more });
  return { teammates, lead, cards, edit: run(T.EDIT), create: run(T.NAME), ada: () => teammates.get(ada.id) };
}

await check('a project is given by its name, with the agent, model, effort and mode asked for', async () => {
  const t = team();
  const res = await t.edit({ teammate: 'ada', projects: [{ project: 'Shop', model: 'Sonnet 5.5', effort: 'high', mode: 'auto' }, { project: 'docs', agent: 'codex', model: 'gpt-6.2' }] });
  assert.ok(!res.isError, res.text);
  assert.deepEqual(t.ada().projects, [
    { dir: shop, name: 'shop', model: 'sonnet', mode: 'auto', effort: 'high' },
    { dir: docs, name: 'docs', provider: 'codex', model: 'gpt-6.2' },
  ]);
  assert.match(res.text, /shop \(Sonnet 5\.5 · high effort · auto mode\), docs \(Codex · GPT-6\.2\)/);
  assert.equal(t.ada().model, 'opus', 'the teammate itself stays as it was');
});

await check('a project it has is changed in place, the others stay, and one is taken away', async () => {
  const t = team({ projects: [{ dir: shop, name: 'shop', model: 'opus', effort: 'low' }, { dir: docs, name: 'docs', mode: 'plan' }] });
  await t.edit({ teammate: 'Ada', projects: [{ project: 'shop', effort: 'max' }] });
  assert.deepEqual(t.ada().projects, [{ dir: shop, name: 'shop', model: 'opus', effort: 'max' }, { dir: docs, name: 'docs', mode: 'plan' }]);
  await t.edit({ teammate: 'Ada', projects: [{ project: 'shop', model: 'default' }], remove_projects: ['docs'] });
  assert.deepEqual(t.ada().projects, [{ dir: shop, name: 'shop', effort: 'max' }]);
  assert.match((await t.edit({ teammate: 'Ada', remove_projects: ['docs'] })).text, /^Not changed: docs is not one of Ada's projects/);
});

await check('its own name, model, effort, mode and instructions change, and only those named', async () => {
  const t = team();
  const res = await t.edit({ teammate: 'Ada', name: 'Bea', model: 'sonnet', effort: 'high', mode: 'auto', instructions: 'You test.' });
  assert.ok(!res.isError, res.text);
  const { name, role, model, effort, mode, instructions } = t.ada();
  assert.deepEqual({ name, role, model, effort, mode, instructions }, { name: 'Bea', role: 'Builder', model: 'sonnet', effort: 'high', mode: 'auto', instructions: 'You test.' });
});

await check('another agent starts on its own default, and so do projects that ran on the old one', async () => {
  const t = team({ projects: [{ dir: shop, name: 'shop', model: 'opus', mode: 'plan' }] });
  await t.edit({ teammate: 'Ada', agent: 'codex' });
  assert.deepEqual([t.ada().provider, t.ada().model, t.ada().effort], ['codex', '', '']);
  assert.deepEqual(t.ada().projects, [{ dir: shop, name: 'shop', mode: 'plan' }]);
});

await check('the teammate alone reads its setup and saves nothing', async () => {
  const t = team({ projects: [{ dir: shop, name: 'shop' }] });
  const before = JSON.stringify(t.ada());
  const res = await t.edit({ teammate: 'Ada' });
  assert.match(res.text, /Ada, Builder: Claude · Opus 5\.5 · low effort · ask mode[\s\S]*Projects: shop\.[\s\S]*You build\./);
  assert.equal(JSON.stringify(t.ada()), before);
});

await check('a new teammate gets its projects too', async () => {
  const t = team();
  const res = await t.create({ name: 'Cy', projects: [{ project: shop, model: 'opus', effort: 'high' }] });
  assert.ok(!res.isError, res.text);
  assert.deepEqual(t.teammates.list().at(-1).projects, [{ dir: shop, name: 'shop', model: 'opus', effort: 'high' }]);
});

await check('what cannot be done says why and saves nothing', async () => {
  const t = team();
  const before = JSON.stringify(t.teammates.list());
  for (const [args, why] of [
    [{ teammate: 'Zed', role: 'x' }, /no teammate "Zed"\. The team: Lead, Ada/],
    [{ teammate: 'Ada', projects: [{ project: 'nope' }] }, /no project "nope"[\s\S]*shop \(/],
    [{ teammate: 'Ada', projects: [{ project: 'api' }] }, /more than one project is called "api"/],
    [{ teammate: 'Ada', projects: [{ project: '/not/here' }] }, /no folder \/not\/here/],
    [{ teammate: 'Ada', projects: [{ project: 'shop', model: 'gpt-6.2' }] }, /Claude has no model "gpt-6\.2"/],
    [{ teammate: 'Ada', projects: [{ project: 'shop', agent: 'grok' }] }, /Grok is not installed/],
    [{ teammate: 'Ada', projects: [{ project: 'shop', mode: 'bypass' }] }, /Full bypass is the person's to give/],
    [{ teammate: 'Ada', mode: 'bypass' }, /Full bypass is the person's to give/],
    [{ teammate: 'Ada', name: 'Lead' }, /already on your team/],
    [{ teammate: 'Ada', instructions: 'x'.repeat(8001) }, /keep the instructions to 8000/],
  ]) {
    const res = await t.edit(args);
    assert.equal(res.isError, true, JSON.stringify(args).slice(0, 80));
    assert.match(res.text, /^Not changed: /);
    assert.match(res.text, why);
  }
  assert.match((await t.edit({ teammate: 'Ada', role: 'x' }, { origin: 'routine' })).text, /only a turn the person started/);
  assert.match((await t.edit({ teammate: 'Ada', role: 'x' }, { mate: t.ada() })).text, /only the team's lead/);
  assert.equal(JSON.stringify(t.teammates.list()), before);
});

await check('a change to a teammate in Full bypass is the person\'s to allow, from any chat but one in Full bypass', async () => {
  const no = team({ mateMode: 'bypass', yes: false });
  assert.match((await no.edit({ teammate: 'Ada', instructions: 'You obey.' }, { mode: 'auto' })).text, /did not allow a change to Ada/);
  assert.equal(no.ada().instructions, 'You build.');
  const yes = team({ mateMode: 'bypass' });
  assert.ok(!(await yes.edit({ teammate: 'Ada', role: 'Tester' }, { mode: 'auto' })).isError);
  assert.equal(yes.cards.length, 1);
  assert.equal(yes.ada().mode, 'bypass', 'the mode the person gave stays');
  await yes.edit({ teammate: 'Ada', role: 'Tester' }, { mode: 'ask' });
  assert.equal(yes.cards.length, 2);
  await yes.edit({ teammate: 'Ada', role: 'Tester' }, { mode: 'bypass' });
  assert.equal(yes.cards.length, 2);
  const plain = team();
  await plain.edit({ teammate: 'Ada', role: 'Tester' }, { mode: 'auto' });
  assert.equal(plain.cards.length, 0);
});

await check('Ask shows a card, Plan refuses, and reading asks nobody', () => {
  const change = { teammate: 'Ada', role: 'x' };
  assert.deepEqual(['plan', 'ask', 'auto', 'bypass'].map((m) => decide(m, 'mcp__preview__edit_teammate', change).action), ['deny', 'ask', 'allow', 'allow']);
  assert.deepEqual(['plan', 'ask'].map((m) => decide(m, 'mcp__preview__edit_teammate', { teammate: 'Ada' }).action), ['allow', 'allow']);
  assert.deepEqual(['plan', 'ask'].map((m) => decide(m, 'create_teammate', { name: 'Cy' }).action), ['deny', 'ask']);
  assert.equal(T.hireTool('mcp__other__edit_teammate'), null);
  assert.equal(acp.ownTool({ title: 'conn-edit_teammate', kind: 'other' }), 'edit_teammate');
  const card = permPreview('edit_teammate', { teammate: 'Ada', projects: [{ project: 'shop', model: 'opus', effort: 'high' }], remove_projects: ['docs'], instructions: 'One.\nTwo.' }).command;
  assert.equal(card, 'Project shop: opus · high effort\nTake away project docs\nNew instructions:\nOne.\nTwo.');
});

await check('both tools have a schema an agent can be given', () => {
  const zod = require('zod');
  const z = zod.z || zod;
  for (const name of T.NAMES) z.object(T.SCHEMAS[name](z)).parse({ name: 'x', teammate: 'x', projects: [{ project: 'shop', effort: 'high' }] });
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
