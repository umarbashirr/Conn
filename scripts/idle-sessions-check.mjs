/* A chat nobody is using gives its CLI back, and nothing in use loses its own.
     node scripts/idle-sessions-check.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createIdleSessions, IDLE_MS } = require('../src/main/idle-sessions.js');

let t = 0;
const sessions = new Map();
const stopped = [];
const kept = new Set();
const idle = createIdleSessions({ sessions, now: () => t, keep: (c) => kept.has(c), stop: (c) => { stopped.push(c); sessions.delete(c); } });
const chat = (name, more = {}) => { const a = Object.defineProperties({ sessionId: `s-${name}`, busy: false, get working() { return this.busy; }, pending: new Map() }, Object.getOwnPropertyDescriptors(more)); sessions.set(name, a); return a; };
const later = (ms) => { for (const end = t + ms; t < end;) { t += Math.min(60_000, end - t); idle.look(); } };

chat('done');
const busy = chat('busy', { busy: true });
chat('agents', { busy: false, working: true });
// An ACP agent's session, which cannot say what it left running.
chat('acp', { working: undefined });
chat('asking', { pending: new Map([['p1', {}]]) });
chat('wakes', { wakes: true });
chat('unsaved', { sessionId: null });
chat('shown'); kept.add('shown');
const used = chat('used');
idle.look();
later(IDLE_MS - 1000);
assert.deepEqual(stopped, [], 'nothing goes before its time');
idle.used(used);
later(1000);
assert.deepEqual(stopped, ['done'], 'only the idle one goes, and a message on its way starts the wait over');
later(IDLE_MS);
assert.deepEqual(stopped, ['done', 'used']);
// A turn that ends starts the wait, however long it ran.
busy.busy = false;
idle.look();
later(IDLE_MS - 1000);
assert.ok(sessions.has('busy'));
later(1000);
assert.ok(!sessions.has('busy'));
// The person moves on from the chat on screen.
kept.delete('shown');
idle.look();
later(IDLE_MS);
assert.deepEqual([...sessions.keys()].sort(), ['acp', 'agents', 'asking', 'unsaved', 'wakes']);

// The real sessions say which kind they are: a background shell counts as work
// in Claude and Codex, and an ACP agent answers nothing.
const { AgentSession } = require('../src/main/agent.js');
const { CodexSession } = require('../src/main/codex.js');
const { AcpSession } = require('../src/main/providers/acp-session.js');
const says = (C, more) => Object.getOwnPropertyDescriptor(C.prototype, 'working')?.get.call({ busy: false, closed: false, unfinished: new Set(), shells: new Set(), ...more });
assert.equal(says(AgentSession), false);
assert.equal(says(AgentSession, { unfinished: new Set(['b1']) }), true);
assert.equal(says(CodexSession), false);
assert.equal(says(CodexSession, { shells: new Set(['i1']) }), true);
assert.equal(says(AcpSession), undefined);
console.log('idle-sessions-check: all passed');
