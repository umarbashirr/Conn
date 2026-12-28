/* The lines the update card shows, out of the notes a release carries
   (src/shared/release.js). */
import assert from 'node:assert';
import { createRequire } from 'node:module';

const { highlights, newer } = createRequire(import.meta.url)('../src/shared/release.js');

const notes = [
  '## Install', '', '**Windows**', '- Download it.', '',
  '## In this version', '', '**Chats *resume* by themselves**', 'Some words about it.', '',
  '**[Slack](https://x.test/a) in one click**', '- detail', '', '## Checksums', '', '**not this**', '',
].join('\r\n');
assert.deepEqual(highlights(notes), ['Chats resume by themselves', 'Slack in one click']);
assert.deepEqual(highlights(notes, 1), ['Chats resume by themselves']);
assert.deepEqual(highlights('- One thing. More of it.\n- Reads 1.5 files\n'), ['One thing', 'Reads 1.5 files']);
for (const nothing of ['', null, undefined, 'Just words.']) assert.deepEqual(highlights(nothing), []);

assert.ok(newer('0.10.0', '0.9.9') && newer('1.0.0', '0.99.99') && newer('0.33.1', '0.33.0'));
assert.ok(!newer('0.33.0', '0.33.0') && !newer('0.9.9', '0.10.0') && !newer('junk', '0.1.0') && !newer(undefined, '0.1.0'));
console.log('PASS the update card reads a release\'s own highlights');
