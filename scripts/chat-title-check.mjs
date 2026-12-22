/* A chat's title: a first message only stands in until the agent names the
   chat, a routine's or a task's name is given on purpose, and the header cuts
   a long one at a word. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chatTitle, givenTitle, shortTitle, SHORT_MAX } = require('../src/shared/chat-title.js');
const { wrapRoutine } = require('../src/shared/routine.js');

const long = "Can we create something like if let's say some model subscription is not available then my teammate picks another";
assert.equal(givenTitle(long), null, 'a typed message only stands in');
assert.equal(chatTitle(long), long, 'and names the chat in full, for the rail and search');
assert.equal(shortTitle(long), "Can we create something like if let's say some model…");
assert.equal(shortTitle('Fix the header'), 'Fix the header');
assert.equal(shortTitle(''), '');
assert.equal(shortTitle(null), '');
const exact = `${'a'.repeat(27)} ${'b'.repeat(28)}`;
assert.equal(shortTitle(exact), exact, 'a title that just fits is whole');
assert.equal(shortTitle(`${exact} more`), `${exact}…`, 'a word that ends at the limit is kept');
assert.equal(shortTitle(`${'word '.repeat(9)}therefore, something else entirely`), `${'word '.repeat(9)}therefore…`, 'no comma before the …');
const run = wrapRoutine({ id: 'r1', name: 'Morning report', keep: true, text: 'Say hi' });
assert.equal(givenTitle(run), chatTitle(run), "a routine's name is given, not a stand-in");
assert.match(givenTitle(run), /Morning report/);
assert.equal([...shortTitle('😀'.repeat(80))].length, SHORT_MAX + 1, 'text with no spaces is cut between characters');
console.log('chat-title-check: all passed');
