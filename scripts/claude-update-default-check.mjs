/* With an old Claude CLI the picker's Default is that CLI's default (Opus 4.8
   on 2.1.175, while Opus 5.6 is current). The label stays true to what runs,
   the row says which update brings the newer model, the catalogue knows the
   5.5 and 5.6 models from the releases that added them, and a model the CLI already
   names is not listed a second time from the catalogue.

   The rows below are what real CLIs answered to supportedModels(). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
delete process.env.ANTHROPIC_BASE_URL;
const driverModule = require('../src/main/driver.js');
const { Driver, modelsFor, withCatalog } = driverModule;

const CLI_2_1_175 = [
  { value: 'default', displayName: 'Default (recommended)', description: 'Opus 4.8 with 1M context · Best for everyday, complex tasks' },
  { value: 'opus[1m]', displayName: 'Opus', description: 'Opus 4.8 with 1M context · Best for everyday, complex tasks' },
  { value: 'claude-fable-5[1m]', displayName: 'Fable', description: 'Fable 5 · Most capable for your hardest and longest-running tasks · Uses your limits ~2× faster than Opus' },
  { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 4.6 · Efficient for routine tasks' },
  { value: 'haiku', displayName: 'Haiku', description: 'Haiku 4.5 · Fastest for quick answers' },
];
const CLI_2_1_346 = [
  { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5 · For complex work and everyday tasks', resolvedModel: 'claude-opus-5-5' },
  { value: 'opus', displayName: 'Opus', description: 'Opus 5.5 · For complex work and everyday tasks', resolvedModel: 'claude-opus-5-5' },
  { value: 'claude-fable-5[1m]', displayName: 'Fable', description: 'Fable 5 · Most capable for your hardest and longest-running tasks · Uses your limits ~2× faster than Opus', resolvedModel: 'claude-fable-5' },
  { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5.5 · Most efficient for simpler tasks', resolvedModel: 'claude-sonnet-5-5' },
  { value: 'haiku', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers', resolvedModel: 'claude-haiku-5-5' },
];
const CLI_2_1_355 = [
  { value: 'default', displayName: 'Default (recommended)', description: 'Use the default model (currently Opus 5.6) · $4/$20 per Mtok', resolvedModel: 'claude-opus-5-6' },
  { value: 'opus', displayName: 'Opus', description: 'Opus 5.6 · For complex work and everyday tasks · $4/$20 per Mtok', resolvedModel: 'claude-opus-5-6' },
  { value: 'fable', displayName: 'Fable', description: 'Fable 5.2 · For your toughest challenges · $8/$40 per Mtok', resolvedModel: 'claude-fable-5-2' },
  { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5.6 · Most efficient for simpler tasks · $2/$10 per Mtok', resolvedModel: 'claude-sonnet-5-6' },
  { value: 'haiku', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)', resolvedModel: 'claude-haiku-5-5' },
];

const failures = [];
function check(name, fn) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
}

const tmps = [];
/* A driver whose cache holds what `version` listed, as a probe writes it. */
function driverOn(version, listed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-update-default-'));
  tmps.push(dir);
  const file = path.join(dir, 'drivers', 'claude.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const base = { installed: true, version, status: 'ready', endpoint: 'anthropic', checkedAt: Date.now(), models: [] };
  fs.writeFileSync(file, JSON.stringify(base));
  // learn() cleans the rows the way a probe does, and keeps the version.
  const cleaned = new Driver({ cacheDir: dir });
  cleaned.learn(listed);
  const rows = typeof withCatalog === 'function' ? withCatalog(cleaned.snapshot.models, version) : cleaned.snapshot.models;
  fs.writeFileSync(file, JSON.stringify({ ...cleaned.snapshot, models: rows }));
  return new Driver({ cacheDir: dir });
}
const names = (models) => models.filter((m) => m.value !== 'default').map((m) => m.displayName);
const def = (models) => models.find((m) => m.value === 'default');

check('the catalogue has the 5.5 models from the releases that added them', () => {
  const values = (v) => modelsFor(v).map((m) => m.value);
  assert.ok(!values('2.1.279').includes('claude-opus-5-5'), 'Opus 5.5 needs 2.1.280');
  assert.ok(values('2.1.280').includes('claude-opus-5-5'), 'Opus 5.5 from 2.1.280');
  assert.ok(!values('2.1.283').includes('claude-sonnet-5-5') && values('2.1.284').includes('claude-sonnet-5-5'), 'Sonnet 5.5 from 2.1.284');
  assert.ok(!values('2.1.292').includes('claude-haiku-5-5') && values('2.1.293').includes('claude-haiku-5-5'), 'Haiku 5.5 from 2.1.293');
  assert.equal(modelsFor('2.1.293')[0].value, 'claude-sonnet-5-5', 'Sonnet still leads');
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6']) assert.ok(!values('2.1.353').includes(id) && values('2.1.354').includes(id), `${id} from 2.1.354`);
  assert.equal(modelsFor('2.1.354')[0].value, 'claude-sonnet-5-6', 'the newest Sonnet leads');
});

check('an old CLI\'s Default stays what it runs and says which update brings the newest Opus', () => {
  const { models } = driverOn('2.1.175', CLI_2_1_175).current({ refresh: false });
  const row = def(models);
  assert.equal(row.displayName, 'Default (Opus 4.8 (1M context))', 'the label is what 2.1.175 runs');
  assert.equal(row.blurb, 'Update Claude Code (2.1.175) for Opus 5.6');
});

check('an old CLI\'s models are each listed once', () => {
  const list = names(driverOn('2.1.175', CLI_2_1_175).current({ refresh: false }).models);
  const twice = list.filter((n, i) => list.indexOf(n) !== i);
  assert.deepEqual(twice, [], `listed twice: ${twice.join(', ')}`);
  for (const n of ['Opus 4.8', 'Opus 4.8 (1M context)', 'Sonnet 4.6', 'Haiku 4.5', 'Opus 4.7', 'Opus 4.6']) assert.ok(list.includes(n), `${n} is offered`);
});

check('a CLI from before Opus 5.6 keeps its Default and names the update', () => {
  const row = def(driverOn('2.1.346', CLI_2_1_346).current({ refresh: false }).models);
  assert.equal(row.displayName, 'Default (Opus 5.5)');
  assert.equal(row.blurb, 'Update Claude Code (2.1.346) for Opus 5.6');
});

check('a current CLI shows Opus 5.6 as Default with no update named, and each model once', () => {
  const { models } = driverOn('2.1.355', CLI_2_1_355).current({ refresh: false });
  const row = def(models);
  assert.equal(row.displayName, 'Default (Opus 5.6)');
  assert.equal(row.blurb, undefined, 'neither an update nor a price');
  assert.equal(models.find((m) => m.value === 'opus').blurb, 'For complex work and everyday tasks');
  const list = names(models);
  assert.deepEqual(list.filter((n, i) => list.indexOf(n) !== i), []);
});

check('a CLI that names Opus 5.5 without its id gets no second Opus 5.5', () => {
  const unresolved = CLI_2_1_346.map(({ resolvedModel, ...m }) => m);
  const list = names(driverOn('2.1.300', unresolved).current({ refresh: false }).models);
  assert.equal(list.filter((n) => n === 'Opus 5.5').length, 1, list.join(', '));
  assert.equal(list.filter((n) => n === 'Sonnet 5.5').length, 1, list.join(', '));
});

check('a Sonnet default on an old CLI points at the newest Sonnet', () => {
  const sonnetFirst = [
    { value: 'default', displayName: 'Default (recommended)', description: 'Sonnet 4.6 · Efficient for routine tasks' },
    ...CLI_2_1_175.slice(1),
  ];
  const row = def(driverOn('2.1.175', sonnetFirst).current({ refresh: false }).models);
  assert.equal(row.displayName, 'Default (Sonnet 4.6)');
  assert.equal(row.blurb, 'Update Claude Code (2.1.175) for Sonnet 5.6');
});

for (const dir of tmps) fs.rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
