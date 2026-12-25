/* Chats that wait for a plan limit to reset (main/limit-resume.js, and which
   chats wait by themselves in ui/lib/limit-wait.js). A fake clock, no Electron.

     node scripts/limit-resume-check.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';

const { limitEnd, waitsByItself } = await import('../src/renderer/ui/lib/limit-wait.js');
const require = createRequire(import.meta.url);
const { createLimitResume, FILE_NAME, GRACE_MS, GAP_MS, STALE_MS } = require('../src/main/limit-resume.js');
const MIN = 60_000;
const HOUR = 60 * MIN;
const dirs = [];
const settle = () => new Promise((r) => setImmediate(r));

// One or more Conn processes over one folder and one clock.
function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-limit-check-'));
  dirs.push(dir);
  const w = { dir, at: 1_800_000_000_000, live: new Set() };
  w.rows = () => JSON.parse(fs.readFileSync(path.join(dir, FILE_NAME), 'utf8')).waiting;
  w.conn = (pid, answer = async () => ({ ok: true })) => {
    w.live.add(pid);
    const c = { started: [], told: [], shown: [] };
    c.api = createLimitResume({
      dir, pid, now: () => w.at, isAlive: (p) => w.live.has(p),
      start: async (row) => { c.started.push(row); return answer(row); },
      notify: (row, body) => c.told.push(body),
      emit: (rows) => c.shown.push(rows),
    });
    c.tick = async () => { c.api.tick(); await settle(); };
    return c;
  };
  return w;
}
const row = (chat, at, more = {}) => ({ chat, session: `s-${chat}`, provider: 'claude', title: chat, at, ...more });
const names = (c) => c.started.map((r) => r.title);

const checks = {
  async 'starts once, a minute after the reset, with what it stopped on'() {
    const w = world();
    const c = w.conn(1);
    assert.deepEqual(c.api.arm(row('a', w.at + HOUR, { project: '/p', mode: 'plan', model: 'opus', effort: 'high', teammate: 't' })), { ok: true, at: w.at + HOUR });
    w.at += HOUR + GRACE_MS - 1;
    await c.tick();
    assert.deepEqual(names(c), []);
    w.at += 1;
    await c.tick();
    const { project, mode, model, effort, teammate, session, chat } = c.started[0];
    assert.deepEqual({ project, mode, model, effort, teammate, session, chat }, { project: '/p', mode: 'plan', model: 'opus', effort: 'high', teammate: 't', session: 's-a', chat: 'a' });
    w.at += HOUR;
    await c.tick();
    assert.equal(c.started.length, 1);
    assert.deepEqual(w.rows(), []);
    assert.deepEqual(c.shown.at(-1), []);
  },
  async 'refuses a reset that has passed, or none'() {
    const w = world();
    const c = w.conn(1);
    for (const at of [w.at, w.at - 1, null, undefined, NaN]) assert.ok(c.api.arm(row('a', at)).error);
    assert.ok(c.api.arm({ at: w.at + 1 }).error);
  },
  async 'a message, a cancel or a delete ends the wait'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    c.api.arm(row('b', w.at + MIN));
    assert.equal(c.api.drop({ chat: 'a' }), true);
    assert.equal(c.api.drop({ session: 's-b' }), true);
    assert.equal(c.api.drop({ chat: 'a', session: null }), false);
    w.at += HOUR;
    await c.tick();
    assert.deepEqual(names(c), []);
  },
  async 'one at a time on a plan, with a gap; another plan does not wait'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    c.api.arm(row('b', w.at + MIN));
    c.api.arm(row('x', w.at + MIN, { provider: 'codex' }));
    w.at += MIN + GRACE_MS;
    await c.tick();
    assert.deepEqual(names(c), ['a', 'x']);
    w.at += GAP_MS - 1;
    await c.tick();
    assert.deepEqual(names(c), ['a', 'x']);
    w.at += 1;
    await c.tick();
    assert.deepEqual(names(c), ['a', 'x', 'b']);
  },
  async 'a fresh limit moves the others on that plan; a weekly one does not'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    c.api.arm(row('x', w.at + MIN, { provider: 'codex' }));
    c.api.arm(row('b', w.at + 72 * HOUR));
    assert.deepEqual(w.rows().map((r) => r.at - w.at), [MIN, MIN, 72 * HOUR]);
    c.api.arm(row('c', w.at + 5 * HOUR));
    assert.deepEqual(w.rows().map((r) => [r.title, r.at - w.at]), [['a', 5 * HOUR], ['x', MIN], ['b', 72 * HOUR], ['c', 5 * HOUR]]);
  },
  async 'waiting twice is one wait'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    c.api.arm(row('a', w.at + HOUR));
    assert.equal(w.rows().length, 1);
    assert.equal(w.rows()[0].at, w.at + HOUR);
  },
  async 'carry on now does not wait'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + HOUR));
    assert.deepEqual(await c.api.now({ chat: 'a' }), { ok: true });
    assert.deepEqual(names(c), ['a']);
    assert.ok((await c.api.now({ chat: 'a' })).error);
  },
  async 'closed and opened again: known by its session, not the old key'() {
    const w = world();
    w.conn(1).api.arm(row('a', w.at + MIN));
    const c = w.conn(2);
    assert.deepEqual(c.api.list(), [], 'a chat of a running window is not ours');
    w.live.delete(1);
    assert.deepEqual(c.api.list().map((r) => [r.chat, r.session]), [['', 's-a']]);
    assert.equal(c.api.drop({ chat: 'a' }), false, 'keys of two windows may collide');
    w.at += HOUR;
    await c.tick();
    assert.deepEqual(c.started.map((r) => [r.chat, r.session, r.pid]), [['', 's-a', 2]]);
  },
  async 'two windows opened after a restart start it once'() {
    const w = world();
    w.conn(1).api.arm(row('a', w.at + MIN));
    w.live.delete(1);
    const slow = () => new Promise(() => {});
    const b = w.conn(2, slow);
    const c = w.conn(3, slow);
    w.at += HOUR / 6;
    await Promise.all([b.tick(), c.tick()]);
    assert.equal(b.started.length + c.started.length, 1);
  },
  async 'a page reload keeps the wait by its session'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    c.api.reloaded();
    assert.deepEqual(c.api.list().map((r) => [r.chat, r.session]), [['', 's-a']]);
  },
  async 'more than a day late is dropped'() {
    const w = world();
    const c = w.conn(1);
    c.api.arm(row('a', w.at + MIN));
    w.at += MIN + STALE_MS + 1;
    await c.tick();
    assert.deepEqual([names(c), w.rows()], [[], []]);
  },
  async 'three failed handovers, then it says so'() {
    const w = world();
    const c = w.conn(1, async () => ({ error: 'no window' }));
    c.api.arm(row('a', w.at + MIN));
    w.at += MIN + GRACE_MS;
    for (let i = 0; i < 5; i++) { await c.tick(); w.at += GAP_MS; }
    assert.equal(c.started.length, 3);
    assert.equal(c.told.length, 1);
    assert.match(c.told[0], /no window/);
    assert.deepEqual(w.rows(), []);
  },
  async 'turning the setting off lets go of ours only'() {
    const w = world();
    w.conn(1).api.arm(row('a', w.at + MIN));
    const c = w.conn(2);
    c.api.arm(row('b', w.at + MIN));
    c.api.clear();
    assert.deepEqual(w.rows().map((r) => r.title), ['a']);
  },
  async 'a broken file is an empty one'() {
    const w = world();
    fs.writeFileSync(path.join(w.dir, FILE_NAME), '{"waiting": [null, 3, {"id": 1}');
    const c = w.conn(1);
    assert.deepEqual(c.api.list(), []);
    assert.equal(c.api.arm(row('a', w.at + MIN)).ok, true);
  },
  async 'which chats wait by themselves'() {
    const now = 1000;
    const end = (kind, retryAt) => ({ id: 'e', kind: 'note', ended: true, turnError: { kind, retryAt } });
    const asked = { id: 'u', kind: 'user', text: 'go' };
    const chat = (items, more) => ({ items, busy: false, ...more });
    const on = () => true;
    const off = () => false;
    const limited = [asked, end('rate_limit', now + HOUR)];
    assert.deepEqual(waitsByItself(chat(limited), { on, now }), { id: 'e', at: now + HOUR });
    assert.equal(waitsByItself(chat(limited), { on: off, now }), null);
    assert.ok(waitsByItself(chat(limited, { resumed: true }), { on: off, now }), 'one carried on waits again');
    for (const more of [{ busy: true }, { quiet: true }]) assert.equal(waitsByItself(chat(limited, more), { on, now }), null);
    for (const by of ['team', 'routine', 'work']) assert.equal(waitsByItself(chat([{ ...asked, [by]: { id: 'x' } }, limited[1]]), { on, now }), null, by);
    assert.equal(waitsByItself(chat([asked, end('rate_limit', now + 72 * HOUR)]), { on, now }), null, 'weekly');
    assert.equal(waitsByItself(chat([asked, end('rate_limit', null)]), { on, now }), null, 'no reset time');
    assert.equal(waitsByItself(chat([asked, end('network', null)]), { on, now }), null);
    assert.equal(limitEnd([...limited, asked]), null, 'answered since');
    assert.equal(limitEnd([...limited, asked, { id: 'd', kind: 'note', ended: true }]), null);
    assert.equal(limitEnd([]), null);
  },
};

try {
  for (const [name, run] of Object.entries(checks)) {
    await run();
    console.log(`PASS ${name}`);
  }
} finally {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}
