/* The bot builder and what a bot wears, in plain node against the real modules.

   What the editor's Describe box and a saved teammate rely on: a sentence
   gives a name, role, colour, mark and outfit from Conn's own lists; what it
   does not say is left out so the form keeps it; a said prop beats the one a
   role brings and "without" takes one off; a teammate wears at most one
   thing on each part, and a file from before props reads as wearing nothing. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const { build, EXAMPLES, SHAPES, ROLES, WEARS } = require(path.join(ROOT, 'src/shared/teammate-builder.js'));
const { MARKS, COLORS, PROPS, propsOf, toggleProp, normalize, ROLE_MAX } = require(path.join(ROOT, 'src/shared/teammate.js'));
const { TEMPLATES } = require(path.join(ROOT, 'src/shared/teammate-templates.js'));

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); passed += 1; } catch (e) { failures.push(`${name}: ${e.message}`); }
};

check('a full sentence fills every field', () => {
  const { fields, heard } = build('Nova, a cheerful violet designer with a beret');
  assert.deepEqual(fields, { name: 'Nova', role: 'Designer', color: 'violet', props: ['beret'] });
  assert.ok(heard.includes('Nova') && heard.includes('designer') && heard.includes('violet'));
});

check('everyday colours and shapes map to the twelve', () => {
  assert.equal(build('a grey boxy one').fields.color, 'graphite');
  assert.equal(build('a grey boxy one').fields.mark, 'stack');
  assert.equal(build('orange and fluffy').fields.color, 'amber');
  assert.equal(build('orange and fluffy').fields.mark, 'dots');
  assert.equal(build('a round pink cat').fields.mark, 'chevron');
  assert.equal(build('a little ghost').fields.mark, 'halfdisc');
});

check('a role brings its outfit, a said prop beats it', () => {
  assert.deepEqual(build('an engineer').fields.props, ['headset']);
  assert.deepEqual(build('an engineer in a hard hat').fields.props, ['hardhat']);
  assert.deepEqual(build('a researcher with a tie').fields.props, ['tie', 'glasses']);
});

check('"without" takes a prop off', () => {
  assert.deepEqual(build('a researcher without glasses').fields.props, []);
  assert.deepEqual(build('a designer, no beret, with a cap').fields.props, ['cap']);
});

check('what is not said is left out', () => {
  assert.deepEqual(build('blue').fields, { color: 'blue' });
  assert.deepEqual(build('').fields, {});
  assert.deepEqual(build('   ').fields, {});
});

check('names come from "named" or a capitalised word, not acronyms or colours', () => {
  assert.equal(build('a QA bot named Lens').fields.name, 'Lens');
  assert.equal(build('Green and round').fields.name, undefined);
  assert.equal(build('The CEO, Ada').fields.name, 'Ada');
  assert.equal(build('a writer called Quill').fields.role, 'Writer');
});

check('words match whole, not inside other words', () => {
  // "cap" in "capsule", "king" in "working", "lead" in "leading".
  assert.deepEqual(build('a capsule always working, leading nothing').fields, { mark: 'bars' });
});

check('every shape, role and outfit names something real', () => {
  for (const [, mark] of SHAPES) assert.ok(MARKS.includes(mark), mark);
  const ids = new Set(PROPS.map((p) => p.id));
  for (const [, label, wears] of ROLES) {
    assert.ok(label.length <= ROLE_MAX, label);
    for (const p of wears) assert.ok(ids.has(p), p);
  }
  for (const p of Object.keys(WEARS)) assert.ok(ids.has(p), p);
  for (const t of TEMPLATES) for (const p of t.props) assert.ok(ids.has(p), `${t.id}: ${p}`);
});

check('every example builds a name, role and colour', () => {
  for (const e of EXAMPLES) {
    const { fields } = build(e);
    assert.ok(fields.name && fields.role && fields.color, e);
    assert.ok(COLORS.some((c) => c.id === fields.color), e);
  }
});

check('one prop per part, known ones only', () => {
  assert.deepEqual(propsOf(['beret', 'cap', 'glasses', 'cape', 'tie', 'bowtie']), ['beret', 'glasses', 'tie']);
  assert.deepEqual(propsOf('tie'), []);
  assert.deepEqual(propsOf(undefined), []);
});

check('toggling a prop swaps out what sat on that part', () => {
  assert.deepEqual(toggleProp(['beret', 'tie'], 'cap'), ['cap', 'tie']);
  assert.deepEqual(toggleProp(['beret', 'tie'], 'beret'), ['tie']);
  assert.deepEqual(toggleProp([], 'glasses'), ['glasses']);
});

check('a saved teammate keeps its props, an old file wears nothing', () => {
  const base = { id: 'tm_abcdef', name: 'Ada', dir: '/tmp/ada' };
  assert.deepEqual(normalize(base).props, []);
  assert.deepEqual(normalize({ ...base, props: ['crown', 'tie', 'hat'] }).props, ['crown', 'tie']);
});

if (failures.length) {
  console.error(failures.join('\n'));
  console.error(`\n${failures.length} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`teammate-builder-check: ${passed} passed`);
