/* Backup models (spec 16) under plain node: the classifier table row by row,
   the next model along a chain, the read-time migration of old teammates, and
   a stub session that fails on its first model and answers on the second. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { unavailable, nextModel } = require('../src/main/backup-models.js');
const { createTracer } = require('../src/main/run-trace.js');
const { normalize } = require('../src/shared/teammate.js');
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

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('backup-models: all checks passed');
