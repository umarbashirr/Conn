'use strict';
/* Describe a teammate, get its bot: the editor's "Describe" box. A sentence
   like "Nova, a cheerful violet designer with a beret" becomes a name, a
   role, a colour, a mark and what it wears, all from Conn's own parts, so
   every teammate stays in one style and keeps its moods. Words only, read
   here on the machine: no model, nothing sent anywhere.

   `build` says what it found, field by field, and `heard` names the words it
   went by, so the editor can show why it chose what it chose. What the
   sentence does not say is left out, and the form keeps what it had. */

const { COLORS, ROLE_MAX, NAME_MAX, propsOf } = require('./teammate.js');

// Roles: the words that name a job, the role written for it, and what that
// job wears unless the sentence says otherwise. First match wins, so the
// longer phrases come first.
const ROLES = [
  [['chief of staff'], 'Chief of staff', ['tie']],
  [['team lead', 'lead', 'manager', 'head of'], 'Team lead', ['tie']],
  [['ceo', 'founder', 'boss'], 'Founder', ['crown']],
  [['engineer', 'developer', 'coder', 'programmer', 'builder'], 'Engineer', ['headset']],
  [['designer', 'artist', 'illustrator'], 'Designer', ['beret']],
  [['researcher', 'research', 'scientist'], 'Researcher', ['glasses']],
  [['analyst', 'finance', 'accountant', 'bookkeeper'], 'Analyst', ['glasses', 'tie']],
  [['devops', 'ops', 'operations', 'infra', 'sre'], 'Ops', ['hardhat']],
  [['writer', 'editor', 'copywriter', 'blogger'], 'Writer', ['bowtie']],
  [['qa', 'tester', 'reviewer'], 'QA', ['glasses']],
  [['support', 'helpdesk', 'customer success'], 'Support', ['headset']],
  [['sales', 'seller', 'account executive'], 'Sales', ['tie']],
  [['marketer', 'marketing', 'social media', 'seo'], 'Marketing', ['cap']],
  [['recruiter', 'hr', 'people ops'], 'People', ['bowtie']],
  [['assistant', 'secretary', 'scheduler'], 'Assistant', ['headset']],
];

// Words for what it wears, by prop.
const WEARS = {
  tie: ['tie', 'necktie', 'suit', 'formal'],
  bowtie: ['bow tie', 'bowtie', 'dapper'],
  glasses: ['glasses', 'spectacles', 'specs', 'nerdy', 'nerd'],
  headset: ['headset', 'headphones', 'earphones'],
  beret: ['beret', 'artsy'],
  hardhat: ['hard hat', 'hardhat', 'helmet', 'construction'],
  cap: ['cap', 'baseball'],
  crown: ['crown', 'royal', 'king', 'queen'],
};
// And for "without": a word that takes a prop off.
const BARE = /\b(?:no|without|bare)\s+(?:a\s+|an\s+|any\s+)?([a-z]+(?:\s[a-z]+)?)/g;

// Colours: their own names, then the everyday ones for the nearest of the twelve.
const HUES = {
  orange: 'amber', yellow: 'amber', gold: 'amber', golden: 'amber', purple: 'violet', lilac: 'violet', lavender: 'violet',
  grey: 'graphite', gray: 'graphite', silver: 'graphite', black: 'graphite', navy: 'indigo', cyan: 'teal', aqua: 'teal',
  turquoise: 'teal', rose: 'pink', magenta: 'pink', crimson: 'red', scarlet: 'red', emerald: 'green', mint: 'green',
  khaki: 'olive', azure: 'sky', 'light blue': 'sky',
};

// Shapes: everyday words for the twelve marks.
const SHAPES = [
  // What it is, before how it is built: "a round cat" is a cat.
  [['cat', 'kitty', 'kitten'], 'chevron'],
  [['bear', 'teddy', 'panda'], 'ring'],
  [['bunny', 'rabbit', 'hare'], 'dots'],
  [['ghost', 'spooky'], 'halfdisc'],
  [['star', 'starry'], 'sun'],
  [['heart', 'lovely', 'sweet'], 'cross'],
  [['angel', 'angelic', 'halo'], 'diamond'],
  [['plant', 'sprout', 'seedling', 'leaf', 'leafy'], 'wave'],
  [['laptop', 'computer'], 'stack'],
  [['robot', 'antenna'], 'bars'],
  [['floating', 'hovering'], 'arcs'],
  [['sporty', 'athletic'], 'slash'],
  [['round', 'circle', 'ball'], 'ring'],
  [['dome', 'chunky', 'stocky'], 'halfdisc'],
  [['tall', 'slim', 'skinny', 'capsule'], 'bars'],
  [['blob', 'soft', 'squishy'], 'cross'],
  [['wavy', 'wobbly', 'wonky'], 'wave'],
  [['pointy'], 'chevron'],
  [['diamond', 'gem'], 'diamond'],
  [['wide', 'flat', 'chubby'], 'slash'],
  [['fluffy', 'fuzzy'], 'dots'],
  [['sunny', 'flower'], 'sun'],
  [['square', 'boxy', 'box', 'block'], 'stack'],
];

const has = (text, word) => new RegExp(`(?:^|[^a-z])${word.replace(/ /g, '\\s+')}(?:$|[^a-z])`).test(text);
const firstOf = (text, words) => words.find((w) => has(text, w));

// Words that start a sentence or a description but are not a name.
const NOT_NAMES = new Set([
  'A', 'An', 'The', 'My', 'Our', 'This', 'That', 'He', 'She', 'They', 'It', 'Who', 'With', 'And', 'I', 'Make', 'Meet',
  'Create', 'Add', 'New', 'Called', 'Named', 'Always', 'Very',
]);

// The name: what follows "named"/"called", else a capitalised word that is
// not a colour, role or plain word, else nothing.
function nameIn(text) {
  const said = text.match(/\b(?:named|called)\s+([\p{Lu}][\p{L}'-]*)/u);
  if (said) return said[1];
  const known = new Set([...COLORS.map((c) => c.name), ...Object.keys(HUES).map((h) => h[0].toUpperCase() + h.slice(1))]);
  for (const m of text.matchAll(/(?:^|[\s,.;:!?"'(])([\p{Lu}][\p{L}'-]{1,})/gu)) {
    const w = m[1];
    if (NOT_NAMES.has(w) || known.has(w) || ROLES.some(([words]) => words.includes(w.toLowerCase()))) continue;
    // An all-caps word is an acronym (QA, CEO), not a name.
    if (w === w.toUpperCase()) continue;
    return w;
  }
  return '';
}

function build(input) {
  const raw = String(input || '').trim();
  const text = raw.toLowerCase();
  const out = {};
  const heard = [];
  if (!raw) return { fields: out, heard };

  const name = nameIn(raw);
  if (name) { out.name = name.slice(0, NAME_MAX); heard.push(name); }

  let worn = [];
  const role = ROLES.find(([words]) => firstOf(text, words));
  if (role) {
    out.role = role[1].slice(0, ROLE_MAX);
    heard.push(firstOf(text, role[0]));
    worn = role[2];
  }

  const color = COLORS.find((c) => has(text, c.id))?.id
    || HUES[Object.keys(HUES).find((h) => has(text, h))];
  if (color) { out.color = color; heard.push(firstOf(text, [color, ...Object.keys(HUES).filter((h) => HUES[h] === color)])); }

  const shape = SHAPES.find(([words]) => firstOf(text, words));
  if (shape) { out.mark = shape[1]; heard.push(firstOf(text, shape[0])); }

  // Said props go first, so a beret said out loud beats the hard hat a role
  // would bring (propsOf keeps the first on each part).
  const said = Object.keys(WEARS).filter((p) => firstOf(text, WEARS[p]));
  const off = new Set();
  for (const m of text.matchAll(BARE)) {
    for (const p of Object.keys(WEARS)) if (WEARS[p].some((w) => m[1].startsWith(w))) off.add(p);
  }
  const wears = propsOf([...said.filter((p) => !off.has(p)), ...worn.filter((p) => !off.has(p))]);
  if (said.length || role || off.size) {
    out.props = wears;
    for (const p of said) if (!off.has(p)) heard.push(firstOf(text, WEARS[p]));
  }

  return { fields: out, heard: [...new Set(heard.filter(Boolean))] };
}

// Examples for the box, one shown at a time.
const EXAMPLES = [
  'Nova, a cheerful violet designer with a beret',
  'Rex, a grey robot ops engineer in a hard hat',
  'Pip, a pink bunny support bot with a headset',
  'Sage, a teal cat researcher with glasses',
  'Max, the team lead, an amber star in a tie',
];

module.exports = { build, EXAMPLES, SHAPES, ROLES, WEARS };
