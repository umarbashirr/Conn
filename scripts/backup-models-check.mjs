/* Backup models (spec 16) under plain node: the classifier table row by row,
   the next model along a chain, the read-time migration of old teammates, and
   a stub session that fails on its first model and answers on the second. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { acted, unavailable, nextModel, autoModel, createOutages } = require('../src/main/backup-models.js');
const { createTracer } = require('../src/main/run-trace.js');
const { normalize } = require('../src/shared/teammate.js');
const { createChatPrefs } = require('../src/main/chat-prefs.js');
const { classify } = require('../src/shared/turn-error.js');

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
};

check('classifier: each unavailable error, worded as the providers word them', () => {
  const rows = [
    [classify.claude({ error: 'authentication_failed' }), 'not_signed_in'],
    [classify.codex({ codexErrorInfo: 'unauthorized', message: '401' }), 'not_signed_in'],
    [classify.acp({ code: -32000, message: 'auth required' }, 'cursor'), 'not_signed_in'],
    [classify.claude({ limit: { status: 'rejected', resetsAt: 1 } }), 'rate_limited'],
    [classify.codex({ codexErrorInfo: 'usageLimitExceeded' }), 'rate_limited'],
    [classify.claude({ text: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' }), 'overloaded'],
    [classify.text('codex', 'stream error: 503 Service Unavailable'), 'overloaded'],
    [{ kind: 'unknown', message: 'No claude on your PATH. Install the Claude CLI, then open a new chat.' }, 'cli_missing'],
    [{ kind: 'unknown', message: 'spawn grok ENOENT' }, 'cli_missing'],
  ];
  for (const [error, want] of rows) assert.equal(unavailable(error), want, JSON.stringify(error));
});

check('classifier: a refusal, a stop, a network blip and an ordinary failure never fall back', () => {
  const rows = [
    classify.stopped('claude', 'refusal'),
    classify.stopped('cursor', 'cancelled'),
    classify.stopped('codex', 'max_tokens'),
    classify.claude({ result: { subtype: 'error_during_execution' } }),
    classify.codex({ codexErrorInfo: 'httpConnectionFailed', message: 'fetch failed' }),
    classify.text('claude', 'Tool permission denied'),
    null,
  ];
  for (const error of rows) assert.equal(unavailable(error), null, JSON.stringify(error));
});

const opus = { provider: 'claude', model: 'opus' };
const sonnet = { provider: 'claude', model: 'sonnet' };
const gpt = { provider: 'codex', model: 'gpt-5.5' };
const limited = { kind: 'rate_limit', message: 'Claude hit its usage limit.' };

check('next model: along the chain, and nowhere after the last', () => {
  const models = [opus, sonnet, gpt];
  assert.deepEqual(nextModel(models, opus, limited).to, sonnet);
  assert.equal(nextModel(models, opus, limited).reason, 'rate_limited');
  assert.equal(nextModel(models, opus, limited).said, 'rate limited');
  assert.deepEqual(nextModel(models, sonnet, limited).to, gpt);
  assert.equal(nextModel(models, gpt, { kind: 'auth', message: 'x' }), null);
});

check('next model: a choice the person made outside the list stays put', () => {
  assert.equal(nextModel([opus, sonnet], { provider: 'claude', model: 'haiku' }, limited), null);
  assert.equal(nextModel([opus, sonnet], opus, { kind: 'unknown', message: 'refused' }), null);
  assert.equal(nextModel(undefined, opus, limited), null);
});

check('next model: Default is the empty model, whichever way it is spelled', () => {
  const models = [{ provider: 'claude', model: '' }, gpt];
  assert.deepEqual(nextModel(models, { provider: 'claude', model: '' }, limited).to, gpt);
  assert.deepEqual(nextModel(models, { provider: 'claude' }, limited).to, gpt);
});

const base = { id: 'tm_aaaaaaaaaaaa', name: 'Dex', dir: '/tmp/dex' };
check('migration: an old file reads as its one model, nothing else', () => {
  const t = normalize({ ...base, provider: 'codex', model: 'gpt-5.5' });
  assert.deepEqual(t.models, [{ provider: 'codex', model: 'gpt-5.5' }]);
  assert.deepEqual(normalize(base).models, [{ provider: 'claude', model: '' }]);
});

check('migration: the teammate\'s own model is always first; bad, repeated and extra backups go', () => {
  const t = normalize({
    ...base, provider: 'claude', model: 'opus',
    models: [{ provider: 'claude', model: 'stale' }, sonnet, { provider: 'nope', model: 'x' }, sonnet, opus, gpt,
      { provider: 'cursor', model: 'a' }, { provider: 'grok', model: 'b' }, { provider: 'copilot', model: 'c' }],
  });
  assert.deepEqual(t.models, [opus, sonnet, gpt, { provider: 'cursor', model: 'a' }, { provider: 'grok', model: 'b' }]);
});

/* A stub session per model: the first is rate limited, the second answers.
   Each turn goes through the tracer, and the fallback is decided from the
   trace's error, as index.js does. */
check('a turn that had called a tool is not to be sent again', () => {
  const end = [{ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: 'API Error: 429' }] } }, { type: 'result', subtype: 'success', is_error: true }];
  const run = (msgs) => { const t = createTracer({ chat: 'c', provider: 'claude', model: 'opus' }); let out = null; for (const m of [...msgs, ...end]) out = t.feed(m) || out; return out; };
  const call = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__gmail__send', input: {} }] } };
  assert.equal(acted(run([])), false);
  assert.equal(acted(run([{ type: 'assistant', message: { content: [{ type: 'text', text: 'Let me see.' }] } }])), false);
  assert.equal(acted(run([call, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'sent' }] } }])), true);
  assert.equal(acted(run([call])), true, 'one with no answer may have gone through');
  assert.equal(acted(null), false);
});

check('a stub session that fails its first model answers on the second', () => {
  const mate = normalize({ ...base, provider: 'claude', model: 'opus', models: [opus, sonnet] });
  const stub = (m) => (m.model === 'opus'
    ? [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 2e9 } },
      { type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: 'API Error: 429' }] } },
      { type: 'result', subtype: 'success', is_error: true }]
    : [{ type: 'assistant', message: { content: [{ type: 'text', text: `answered on ${m.model}` }] } },
      { type: 'result', subtype: 'success', modelUsage: { [m.model]: { inputTokens: 3, outputTokens: 2 } } }]);
  let current = mate.models[0];
  const traces = [];
  for (let hop = 0; hop < 5; hop++) {
    const tracer = createTracer({ chat: 'c', provider: current.provider, model: current.model });
    let trace = null;
    for (const msg of stub(current)) trace = tracer.feed(msg) || trace;
    const fallback = trace.ok ? null : nextModel(mate.models, current, trace.error);
    if (fallback) trace.fallback = fallback;
    traces.push(trace);
    if (!fallback) break;
    current = fallback.to;
  }
  assert.equal(traces.length, 2);
  assert.equal(traces[0].ok, false);
  assert.deepEqual(traces[0].fallback.to, sonnet);
  assert.equal(traces[0].fallback.reason, 'rate_limited');
  assert.equal(traces[1].ok, true);
  assert.equal(traces[1].model, 'sonnet');
  assert.equal(traces[1].steps[0].summary, 'answered on sonnet');
});

check('a chat on Default is still Default once its session names the model', () => {
  const p = createChatPrefs();
  p.setModel('c', '');
  p.cameUpOn('c', 'codex', 'gpt-5.5');
  assert.equal(p.modelOf('c'), 'gpt-5.5');
  assert.equal(p.listedModelOf('c', 'codex', null), '');
  p.cameUpOn('c', 'codex', 'gpt-5.5');
  assert.equal(p.listedModelOf('c', 'codex', null), '', 'a second session of the chat');
  p.setModel('c', 'gpt-5.4');
  assert.equal(p.listedModelOf('c', 'codex', null), 'gpt-5.4', 'a pick the person made');
  p.setModel('d', 'gpt-5.5');
  p.cameUpOn('d', 'codex', 'gpt-5.5');
  assert.equal(p.listedModelOf('d', 'codex', null), 'gpt-5.5');
});

const NOW = 1_800_000_000_000;
const ready = (id, account = 'me') => ({ id, installed: true, status: 'ready', account });
const plan = (usedPercent, id = 'primary', resetsAt = NOW + 1e6) => ({ windows: [{ id, usedPercent, resetsAt: new Date(resetsAt).toISOString() }] });
const auto = (over = {}) => autoModel({
  models: [opus], current: opus, error: limited, now: NOW, plans: {}, out: () => false,
  providers: [ready('claude'), ready('codex'), ready('cursor')],
  catalog: [{ provider: 'codex', value: 'gpt-5.5' }, { provider: 'cursor', value: 'auto' }, { provider: 'opencode', value: 'paid', open: false }, { provider: 'opencode', value: 'free', open: true }],
  chosen: () => null, ...over,
});

check('automatic: another ready agent, never the one that failed', () => {
  assert.deepEqual(auto().to, gpt);
  assert.equal(auto().auto, true);
  assert.equal(auto({ providers: [ready('claude')] }), null);
  assert.equal(auto({ error: { kind: 'unknown', message: 'refused' } }), null);
});

check('automatic: missing, signed-out, spent and recently failed agents are skipped', () => {
  const pick = (over) => auto(over)?.to.provider;
  assert.equal(pick({ providers: [{ ...ready('codex'), installed: false }, ready('cursor')] }), 'cursor');
  assert.equal(pick({ providers: [{ ...ready('codex'), status: 'error' }, ready('cursor')] }), 'cursor');
  assert.equal(pick({ plans: { codex: plan(100) } }), 'cursor');
  assert.equal(pick({ plans: { codex: plan(100, 'primary', NOW - 1) } }), 'codex');
  assert.equal(pick({ out: (id) => id === 'codex' }), 'cursor');
});

check('automatic: most plan left, a seen account first, OpenCode last', () => {
  const pick = (over) => auto(over).to.provider;
  assert.equal(pick({ plans: { codex: plan(90) } }), 'cursor');
  assert.equal(pick({ providers: [ready('codex', null), ready('cursor')] }), 'cursor');
  assert.equal(pick({ providers: [ready('opencode'), ready('cursor', null)] }), 'cursor');
});

check('automatic: a spent per-model Claude window does not rule Claude out', () => {
  const from = { current: gpt, providers: [ready('claude')], models: [gpt] };
  assert.deepEqual(auto({ ...from, plans: { claude: plan(100, 'seven_day_opus') } }).to, { provider: 'claude', model: '' });
  assert.equal(auto({ ...from, plans: { claude: plan(100, 'seven_day') } }), null);
});

check('automatic: the teammate\'s own entry, then the last used model, then the first open one', () => {
  const only = { providers: [ready('codex')] };
  assert.equal(auto({ ...only, models: [opus, { provider: 'codex', model: 'mine' }] }).to.model, 'mine');
  const catalog = [{ provider: 'codex', value: 'a' }, { provider: 'codex', value: 'b' }];
  assert.equal(auto({ ...only, catalog, chosen: () => 'b' }).to.model, 'b');
  assert.equal(auto({ ...only, catalog, chosen: () => 'gone' }).to.model, 'a');
  assert.equal(auto({ providers: [ready('opencode')], chosen: () => 'paid' }).to.model, 'free');
});

check('outages: out until the reset, cleared by a turn that works', () => {
  let t = NOW;
  const o = createOutages({ now: () => t });
  o.failed('codex', { kind: 'unknown', message: 'refused' });
  assert.equal(o.out('codex'), false);
  o.failed('codex', { ...limited, retryAt: NOW + 5 * 3600e3 });
  t += 4 * 3600e3;
  assert.equal(o.out('codex'), true);
  t += 2 * 3600e3;
  assert.equal(o.out('codex'), false);
  o.failed('codex', limited);
  o.worked('codex');
  assert.equal(o.out('codex'), false);
});

check('automatic: a chain where every plan is spent ends, each agent tried once', () => {
  const o = createOutages({ now: () => NOW });
  const tried = [];
  let current = opus;
  for (let hop = 0; hop < 10 && current; hop++) {
    tried.push(current.provider);
    o.failed(current.provider, limited);
    current = auto({ current, out: o.out })?.to;
  }
  assert.deepEqual(tried, ['claude', 'codex', 'cursor']);
});

check('automatic: off unless the file says so', () => {
  assert.equal(normalize(base).autoBackup, false);
  assert.equal(normalize({ ...base, autoBackup: true }).autoBackup, true);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('backup-models: all checks passed');
