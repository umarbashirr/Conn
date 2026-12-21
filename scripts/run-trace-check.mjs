/* The run trace (spec 16) under plain node: event fixtures in each provider's
   shape go through the tracer, and the store keeps, finds and ages the lines. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTracer, createTraceStore } = require('../src/main/run-trace.js');
const here = path.dirname(new URL(import.meta.url).pathname);

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
};

// A clock the fixtures move by hand, so durations are exact.
const clock = (start = Date.UTC(2026, 11, 21, 10)) => {
  let t = start;
  return { now: () => t, at: (ms) => { t = start + ms; } };
};
const run = (tracer, c, events) => {
  let out = null;
  for (const [ms, msg] of events) { c.at(ms); out = tracer.feed(msg) || out; }
  return out;
};
const use = (id, name, input) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const res = (id, content, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const text = (t) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text: t }] } });

check('claude: two tools, a reply, tokens from modelUsage', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c1', provider: 'claude', now: c.now, session: () => 's1', newId: () => '20261221-aaaaaaaa' });
  const t = run(tr, c, [
    [0, { type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's1' }],
    [100, use('t1', 'Bash', { command: 'npm test' })],
    [900, res('t1', 'all green')],
    [1000, use('t2', 'Read', { file_path: '/p/src/index.js' })],
    [1100, res('t2', 'file text')],
    [2500, text('Tests pass.')],
    [2600, { type: 'result', subtype: 'success', duration_ms: 2600, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 300, cacheCreationInputTokens: 5 } } }],
  ]);
  assert.equal(t.turn, '20261221-aaaaaaaa');
  assert.equal(t.model, 'claude-opus-5-5');
  assert.equal(t.session, 's1');
  assert.equal(t.ok, true);
  assert.equal(t.ended - t.started, 2600);
  assert.deepEqual(t.tokens, { in: 15, out: 20, cache: 300 });
  assert.deepEqual(t.steps.map((s) => [s.kind, s.name, s.ended - s.started, s.ok]), [
    ['tool', 'Bash', 800, true], ['tool', 'Read', 100, true], ['text', 'reply', 1400, true],
  ]);
  assert.equal(t.steps[0].summary, 'npm test');
});

check('claude: the second turn counts only its own tokens', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c1', provider: 'claude', now: c.now });
  const mu = (i, o) => ({ m: { inputTokens: i, outputTokens: o, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } });
  run(tr, c, [[0, text('a')], [10, { type: 'result', subtype: 'success', modelUsage: mu(100, 10) }]]);
  const t = run(tr, c, [[20, text('b')], [30, { type: 'result', subtype: 'success', modelUsage: mu(160, 25) }]]);
  assert.deepEqual(t.tokens, { in: 60, out: 15, cache: 0 });
});

check('claude: two tools and a rate limit end in an error step, worded as the window does', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c1', provider: 'claude', now: c.now });
  const t = run(tr, c, [
    [0, use('t1', 'Grep', { pattern: 'TODO' })],
    [50, res('t1', 'none')],
    [60, use('t2', 'Bash', { command: 'ls' })],
    [70, res('t2', 'a b')],
    [80, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.UTC(2026, 11, 21, 12) / 1000) } }],
    [90, { type: 'assistant', error: 'rate_limit', message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: 429 rate limited' }] } }],
    [100, { type: 'result', subtype: 'error_during_execution', is_error: true }],
  ]);
  assert.equal(t.ok, false);
  assert.deepEqual(t.steps.map((s) => s.kind), ['tool', 'tool', 'error']);
  assert.equal(t.steps[2].name, 'rate_limit');
  assert.match(t.steps[2].summary, /hit its usage limit/);
  assert.equal(t.error.kind, 'rate_limit');
});

check('a failed tool keeps its error text; a call never answered did not finish', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c1', provider: 'claude', now: c.now });
  const t = run(tr, c, [
    [0, use('t1', 'Bash', { command: 'exit 3' })],
    [40, res('t1', [{ type: 'text', text: 'Exit code 3' }], true)],
    [50, use('t2', 'Bash', { command: 'sleep 99' })],
    [90, { type: 'result', subtype: 'success' }],
  ]);
  assert.deepEqual(t.steps.map((s) => [s.ok, s.detail]), [[false, 'Exit code 3'], [false, 'did not finish']]);
  assert.equal(t.steps[1].ended, t.ended);
});

check('codex shape: turnError from the result, cumulative modelUsage', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c2', provider: 'codex', model: 'gpt-5.5', now: c.now });
  const t = run(tr, c, [
    [0, use('call_1', 'shell', { command: ['ls'] })],
    [30, res('call_1', 'ok')],
    [40, { type: 'result', subtype: 'error', is_error: true, duration_ms: 40, turnError: { kind: 'network', message: 'Codex could not reach its servers.', detail: 'stream disconnected' },
      modelUsage: { 'gpt-5.5': { inputTokens: 7, outputTokens: 3, cacheReadInputTokens: 2, cacheCreationInputTokens: 0 } } }],
  ]);
  assert.equal(t.model, 'gpt-5.5');
  assert.deepEqual(t.steps.map((s) => [s.kind, s.name]), [['tool', 'shell'], ['error', 'network']]);
  assert.equal(t.steps[1].detail, 'stream disconnected');
  assert.deepEqual(t.tokens, { in: 7, out: 3, cache: 2 });
});

check('ACP shape: a stop reason without turnError is worded by provider', () => {
  const c = clock();
  const tr = createTracer({ chat: 'c3', provider: 'cursor', model: 'auto', now: c.now });
  const t = run(tr, c, [[0, text('partial')], [10, { type: 'result', subtype: 'max_tokens', duration_ms: 10 }]]);
  assert.equal(t.steps.at(-1).kind, 'error');
  assert.match(t.steps.at(-1).summary, /^Cursor hit its output limit/);
  assert.deepEqual(t.tokens, { in: 0, out: 0, cache: 0 });
});

check('a recorded Claude CLI turn (two Bash calls, one failing) traces as it ran', () => {
  const file = path.join(here, 'fixtures/run-trace/claude-turn.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  let t = 0;
  const tr = createTracer({ chat: 'rec', provider: 'claude', now: () => t });
  let out = null;
  for (const { at, msg } of lines) { t = at; out = tr.feed(msg) || out; }
  const tools = out.steps.filter((s) => s.kind === 'tool');
  assert.deepEqual(tools.map((s) => [s.name, s.ok]), [['Bash', true], ['Bash', false]]);
  assert.ok(out.steps.some((s) => s.kind === 'text'));
  assert.ok(out.tokens.in + out.tokens.cache > 0, 'tokens counted');
  assert.ok(out.model);
});

check('store: append, find by id, skip a broken line, age out old days', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-trace-'));
  const day = Date.UTC(2026, 11, 21, 10);
  const store = createTraceStore(dir, { now: () => day });
  const a = { turn: '20261221-0000000a', chat: 'c', steps: [] };
  const b = { turn: '20261221-0000000b', chat: 'c', steps: [] };
  assert.ok(store.append(a));
  fs.appendFileSync(path.join(store.folder, '20261221.jsonl'), '{"turn":"20261221-0000000b", broken\n');
  assert.ok(store.append(b));
  assert.deepEqual(store.get(a.turn), a);
  assert.deepEqual(store.get(b.turn), b);
  assert.equal(store.get('20261221-ffffffff'), null);
  assert.equal(store.get('../../etc/passwd'), null);
  assert.equal(fs.statSync(path.join(store.folder, '20261221.jsonl')).mode & 0o777, 0o600);
  fs.writeFileSync(path.join(store.folder, '20261101.jsonl'), '{}\n');
  createTraceStore(dir, { now: () => day });
  assert.ok(!fs.existsSync(path.join(store.folder, '20261101.jsonl')), 'a day past 30 is gone');
  assert.ok(fs.existsSync(path.join(store.folder, '20261221.jsonl')));
  fs.rmSync(dir, { recursive: true, force: true });
});

check('perf: a 200-step turn costs under 5 ms to trace and write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-trace-'));
  const store = createTraceStore(dir);
  const events = [];
  for (let i = 0; i < 200; i++) {
    events.push(use(`t${i}`, 'Bash', { command: `echo ${'x'.repeat(400)} ${i}` }));
    events.push(res(`t${i}`, 'y'.repeat(2000), i % 50 === 0));
  }
  const result = { type: 'result', subtype: 'success', modelUsage: { m: { inputTokens: 1, outputTokens: 1 } } };
  const times = [];
  for (let round = 0; round < 25; round++) {
    const tr = createTracer({ chat: 'p', provider: 'claude' });
    const t0 = process.hrtime.bigint();
    for (const e of events) tr.feed(e);
    store.append(tr.feed(result));
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((x, y) => x - y);
  const median = times[12];
  console.log(`     200 steps: median ${median.toFixed(2)} ms, max ${times.at(-1).toFixed(2)} ms over 25 runs`);
  assert.ok(median < 5, `median ${median} ms`);
  fs.rmSync(dir, { recursive: true, force: true });
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('run-trace: all checks passed');
