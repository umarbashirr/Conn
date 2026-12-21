/* Approval rules for app actions (docs/plans/teammates/specs/15-approval-rules.md),
   in plain node against the real modules. A stub app records every call that
   reaches it; the gate runs the way index.js readAppForChat runs it, with a
   stand-in card that answers Allow, Always or Deny. The proof in the app is
   the drive.mjs run in the spec. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const A = require('../src/shared/app-approval.js');
const { createAppApprovals } = require('../src/main/app-approvals.js');

function fixture(t, people = ['ada', 'wren']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-app-approvals-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'app-approvals.json');
  const approvals = createAppApprovals({ file, teammate: (id) => people.includes(id) });
  const calls = [];
  const cards = [];
  // The stub app: what reached it, in order.
  const app = { run: async (teammate, args) => { calls.push({ teammate, args }); return 'ok'; } };
  async function call(teammate, appId, args, answer = 'deny') {
    await approvals.gate({
      teammate, app: appId, args,
      ask: async (card) => {
        cards.push(card);
        if (answer === 'always') card.always();
        return answer !== 'deny';
      },
    });
    return app.run(teammate, args);
  }
  return { root, file, approvals, calls, cards, call };
}

test('reads go through by default and never show a card', async (t) => {
  const { call, calls, cards } = fixture(t);
  assert.equal(await call('ada', 'github', { kind: 'issues' }), 'ok');
  assert.equal(await call('ada', 'gmail', { kind: 'threads', query: 'is:unread' }), 'ok');
  assert.equal(calls.length, 2);
  assert.equal(cards.length, 0);
});

test('every action in the tool tables defaults from writes', () => {
  assert.equal(A.defaultOf({ writes: true }), 'ask');
  assert.equal(A.defaultOf({ writes: false }), 'allow');
  for (const [app, { tool }] of Object.entries(A.APPS)) {
    for (const [action, entry] of Object.entries(tool.ACTIONS)) {
      assert.equal(A.defaultFor(app, action), entry.writes ? 'ask' : 'allow', `${app}:${action}`);
    }
  }
});

test('a denied action never reaches the app and the agent gets the refusal', async (t) => {
  const { approvals, call, calls, cards } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  await assert.rejects(call('ada', 'github', { kind: 'issues' }, 'deny'), (err) => {
    assert.equal(err.message, A.refusal('github', 'issues'));
    assert.match(err.message, /denied this GitHub action \(read issues\)/);
    return true;
  });
  assert.equal(calls.length, 0);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'Read issues in GitHub?');
  assert.equal(cards[0].reason, 'You set GitHub to ask before this.');
});

test('Allow lets one call through once and the next call asks again', async (t) => {
  const { approvals, call, calls, cards } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'gmail', action: 'messages', decision: 'ask' });
  assert.equal(await call('ada', 'gmail', { kind: 'messages', id: 'abc' }, 'allow'), 'ok');
  assert.equal(calls.length, 1);
  await assert.rejects(call('ada', 'gmail', { kind: 'messages' }, 'deny'));
  assert.equal(calls.length, 1);
  assert.equal(cards.length, 2);
});

test('Always writes a rule and the next call does not ask', async (t) => {
  const { approvals, call, calls, cards } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'github', action: 'pulls', decision: 'ask' });
  await call('ada', 'github', { kind: 'pulls' }, 'always');
  await call('ada', 'github', { kind: 'pulls', number: 4 }, 'deny');
  assert.equal(calls.length, 2);
  assert.equal(cards.length, 1);
  assert.equal(approvals.list({ teammate: 'ada', app: 'github' }).actions.find((a) => a.action === 'pulls').decision, 'allow');
});

test('a rule is per teammate, app and action', async (t) => {
  const { approvals, call, calls } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  await call('wren', 'github', { kind: 'issues' }, 'deny');
  await call('ada', 'github', { kind: 'pulls' }, 'deny');
  await call('ada', 'gmail', { kind: 'messages' }, 'deny');
  await assert.rejects(call('ada', 'github', { kind: 'issues' }, 'deny'));
  assert.deepEqual(calls.map((c) => `${c.teammate}:${c.args.kind}`), ['wren:issues', 'ada:pulls', 'ada:messages']);
});

test('a rule changed between calls applies to the next call, from another window too', async (t) => {
  const { file, approvals, call, calls } = fixture(t);
  const other = createAppApprovals({ file, teammate: () => true });
  await call('ada', 'github', { kind: 'issues' });
  other.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  await assert.rejects(call('ada', 'github', { kind: 'issues' }, 'deny'));
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'allow' });
  await call('ada', 'github', { kind: 'issues' }, 'deny');
  assert.equal(calls.length, 2);
});

test('two windows writing different rules keep both', (t) => {
  const { file, approvals } = fixture(t);
  const other = createAppApprovals({ file, teammate: () => true });
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  other.set({ teammate: 'wren', app: 'gmail', action: 'threads', decision: 'ask' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.version, 1);
  assert.deepEqual(Object.keys(saved.rules).sort(), ['ada:github:issues', 'wren:gmail:threads']);
  assert.equal((fs.statSync(file).mode & 0o777), 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp') || name.endsWith('.lock')), []);
});

test('a corrupt file is set aside and the defaults apply', async (t) => {
  const { root, file, approvals, call, calls } = fixture(t);
  fs.writeFileSync(file, '{"rules": {');
  await call('ada', 'github', { kind: 'issues' });
  assert.equal(calls.length, 1);
  assert.ok(fs.readdirSync(root).some((name) => name.startsWith('app-approvals.json.corrupt-')));
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  await assert.rejects(call('ada', 'github', { kind: 'issues' }, 'deny'));
});

test('a stored entry that is not a rule is dropped', async (t) => {
  const { file, call, calls } = fixture(t);
  fs.writeFileSync(file, JSON.stringify({ version: 1, rules: {
    a: { teammate: 'ada', app: 'github', action: 'delete_repo', decision: 'allow' },
    b: { teammate: 'ada', app: 'slack', action: 'issues', decision: 'ask' },
    c: { teammate: 'ada', app: 'github', action: 'issues', decision: 'maybe' },
    d: { teammate: 'ada', app: 'github', action: 'pulls', decision: 'ask' },
  } }));
  await call('ada', 'github', { kind: 'issues' });
  await assert.rejects(call('ada', 'github', { kind: 'pulls' }, 'deny'));
  assert.equal(calls.length, 1);
});

test('set refuses what is not a rule for a current teammate', (t) => {
  const { approvals, file } = fixture(t);
  for (const bad of [
    { teammate: 'ghost', app: 'github', action: 'issues', decision: 'ask' },
    { teammate: 'ada', app: 'github', action: 'issues', decision: 'never' },
    { teammate: 'ada', app: 'github', action: 'push', decision: 'ask' },
    { teammate: 'ada:x', app: 'github', action: 'issues', decision: 'ask' },
    null,
  ]) assert.throws(() => approvals.set(bad), /Choose a current teammate/);
  assert.equal(fs.existsSync(file), false);
});

test('an argument that names no action is left to the app, which refuses it', async (t) => {
  const { approvals, call, cards } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'github', action: 'issues', decision: 'ask' });
  await call('ada', 'github', { kind: 'nope' }, 'deny');
  assert.equal(cards.length, 0);
});

test('list gives the tool table in order with each decision', (t) => {
  const { approvals } = fixture(t);
  approvals.set({ teammate: 'ada', app: 'gmail', action: 'threads', decision: 'ask' });
  assert.deepEqual(approvals.list({ teammate: 'ada', app: 'gmail' }).actions, [
    { action: 'messages', label: 'Read messages', writes: false, decision: 'allow' },
    { action: 'threads', label: 'Read threads', writes: false, decision: 'ask' },
  ]);
});
