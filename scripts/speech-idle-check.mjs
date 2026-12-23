/* Conn's speech model is loaded for someone who dictates, and only while they do.
     node scripts/speech-idle-check.mjs */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import Module, { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? { app: { getPath: () => '/tmp' }, systemPreferences: {} } : load(name, ...rest));

const IDLE = 80;
const real = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms === 5 * 60 * 1000 ? IDLE : ms, ...a);
const sleep = (ms) => new Promise((r) => real(r, ms));

const forks = [];
let answers = true;
require('node:child_process').fork = () => {
  const child = new EventEmitter();
  Object.assign(child, {
    killed: false, asked: [],
    // Exits a moment after it is told to, as a process does.
    kill() { child.killed = true; real(() => child.emit('exit', null, 'SIGTERM'), 30); },
    send(m) { child.asked.push(m.type); if (answers) real(() => child.emit('message', { id: m.id, ok: true, text: 'hello' }), 5); },
  });
  forks.push(child);
  return child;
};
const dictation = require('../src/main/dictation.js');
const speech = require('../src/main/builtin-speech.js');
const audio = new Int16Array(1600);

assert.deepEqual(await dictation.arm({}, { probe: true }), { ok: true });
assert.equal(forks.length, 0, 'a window opening loads nothing');
assert.equal((await dictation.arm({ command: 'no-such-program {file}' }, { probe: true })).ok, false, 'and still finds a broken command');

await dictation.arm({});
assert.deepEqual(forks[0].asked, ['warm'], 'pressing the mic does');
assert.deepEqual(await dictation.transcribe({}, audio), { ok: true, text: 'hello' });
assert.equal(forks.length, 1);
await sleep(IDLE / 2);
await dictation.transcribe({}, audio);
await sleep(IDLE / 2 + 10);
assert.equal(forks[0].killed, false, 'idle counts from the last take');
await sleep(IDLE);
assert.equal(forks[0].killed, true, 'then it goes');

// A take right after it went, before the old process has exited.
speech.stop();
const next = dictation.transcribe({}, audio);
assert.deepEqual(await next, { ok: true, text: 'hello' });
speech.stop();
const again = dictation.transcribe({}, audio);
await sleep(35);
assert.deepEqual(await again, { ok: true, text: 'hello' }, 'the old process exiting fails nothing');

// A take longer than the idle time keeps its process.
answers = false;
const before = forks.length;
const slow = speech.transcribe(audio).catch((e) => e.message);
await sleep(IDLE * 2);
assert.equal(forks.at(-1).killed, false);
forks.at(-1).emit('exit', 1, null);
assert.match(await slow, /stopped \(code 1\)/, 'a crash fails the take');
assert.equal(forks.length, before);

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
assert.match(read('src/renderer/ui/lib/dictation.js'), /arm\(\{ probe: true \}\)/);
assert.match(read('src/main/index.js'), /'dictation:arm', \(_e, \{ probe \} = \{\}\)/);
console.log('speech-idle-check ok');
process.exit(0);
