#!/usr/bin/env node
/* What the CLIs report beside the conversation, and how Conn passes it on:
   retries, refusals and warnings; an MCP server's questions; and codex's live
   command output, commands left running, and own reviewer. Plain node, with a
   stand-in for codex's app-server speaking the shapes codex 0.179.0 sent. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';

const require = createRequire(import.meta.url);
// Nothing here may read a real codex home, or run a real codex.
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-cli-news-'));
process.env.CODEX_HOME = path.join(process.env.HOME, '.codex');
require('../src/main/shell-env.js').ready = async () => process.env.PATH;
require('../src/main/codex-driver.js').codexBinary = () => '/nonexistent/codex';
const { claudeNotice, codexNotice } = require('../src/shared/cli-notice.js');
const { formOf } = require('../src/shared/mcp-form.js');
const { questionsOf, replyOf } = require('../src/shared/ask-answers.js');
const { AppServer } = require('../src/main/codex-rpc.js');
const { CodexSession } = require('../src/main/codex.js');
const { AgentSession } = require('../src/main/agent.js');
const { createTracer } = require('../src/main/run-trace.js');
const { modelsFor, settingsDelivery } = require('../src/main/driver.js');
const { nextSteps } = await import('../src/renderer/ui/lib/next-steps.js');

const check = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); process.exitCode = 1; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sys = (subtype, rest) => ({ type: 'system', subtype, ...rest });

await check('claude: a retry says why, when and how many', () => {
  assert.equal(claudeNotice(sys('api_retry', { attempt: 2, max_retries: 10, retry_delay_ms: 8200, error_status: 529, error: 'overloaded' })).text,
    'Claude is overloaded. Trying again in 8s (2 of 10).');
  assert.match(claudeNotice(sys('api_retry', { attempt: 1, max_retries: 10, retry_delay_ms: 10, error_status: null, error: 'unknown' })).text, /could not be reached\. Trying again in 1s/);
  assert.match(claudeNotice(sys('api_retry', { attempt: 1, max_retries: 1, retry_delay_ms: 1, usage_limit: { resets_at: 1797938560 } })).text, /usage limit\. It carries on by itself at/);
});
await check('claude: a refusal names both models, and only the passing kind is a retry', () => {
  const n = claudeNotice(sys('model_refusal_fallback', { original_model: 'claude-opus-5-6', fallback_model: 'claude-opus-5-5[1m]', api_refusal_category: 'cyber', scope: 'session' }));
  assert.equal(n.text, 'Opus 5.6 declined this (cyber), so Opus 5.5 answered. The rest of this chat stays on it.');
  assert.equal(n.kind, 'info');
  assert.equal(claudeNotice(sys('informational', { level: 'info', content: 'x' })), null);
  assert.equal(claudeNotice(sys('init')), null);
  assert.equal(claudeNotice({ type: 'assistant' }), null);
});
await check('codex: reroutes and warnings are said, the bubblewrap one is not', () => {
  assert.match(codexNotice('model/rerouted', { fromModel: 'a', toModel: 'b', reason: 'highRiskCyberActivity' }).text, /from a to b after a cyber-safety check/);
  assert.equal(codexNotice('configWarning', { summary: "Codex's Linux sandbox uses bubblewrap" }), null);
  const dev = (names) => codexNotice('warning', { message: `Under-development features enabled: ${names}. They are incomplete.` });
  assert.equal(dev('default_mode_request_user_input'), null, 'Conn turned that one on itself');
  assert.ok(dev('default_mode_request_user_input, theirs'));
  assert.equal(codexNotice('deprecationNotice', { summary: '-c is going away', details: 'use flags' }).once, true);
  assert.equal(codexNotice('error', { willRetry: false, error: { message: 'x' } }), null);
});

const SCHEMA = {
  type: 'object',
  required: ['name', 'count', 'colour', 'tags'],
  properties: {
    name: { type: 'string', title: 'Name', minLength: 2 },
    count: { type: 'integer', minimum: 1, maximum: 5 },
    colour: { type: 'string', enum: ['r', 'g'], enumNames: ['Red', 'Green'] },
    tags: { type: 'array', items: { anyOf: [{ const: 'a', title: 'One' }, { const: 'b', title: 'One, two' }] } },
    ok: { type: 'boolean', title: 'Ok' },
    mail: { type: 'string', format: 'email' },
  },
};
await check('mcp form: fields become questions, answers come back typed', () => {
  const form = formOf({ server: 'docs', message: 'Tell me', schema: SCHEMA });
  const qs = questionsOf(form.input);
  assert.deepEqual(qs.map((q) => [q.question, q.options.length, !!q.only, !!q.optional]), [
    ['Name', 0, false, false], ['count', 0, false, false], ['colour', 2, true, false], ['tags', 2, true, false],
    ['Ok (optional)', 2, true, true], ['mail (optional)', 0, false, true]]);
  const reply = replyOf(qs, { colour: 'Green', tags: ['One, two', 'One'], 'Ok (optional)': 'No' }, { Name: 'Ada', count: '3' });
  assert.equal(reply.complete, true, 'optional ones may stay empty');
  assert.deepEqual(form.read(reply.answers).content.tags.sort(), ['a', 'b']);
  assert.deepEqual({ ...form.read(reply.answers).content, tags: 0 }, { name: 'Ada', count: 3, colour: 'g', tags: 0, ok: false });
});
await check('mcp form: a value the schema refuses is named, not sent', () => {
  const { read } = formOf({ server: 'docs', schema: SCHEMA });
  const good = { Name: 'Ada', count: '3', colour: 'Red', tags: 'One' };
  assert.match(read({ ...good, count: '9' }).problem, /5 or less/);
  assert.match(read({ ...good, count: '1.5' }).problem, /whole number/);
  assert.match(read({ ...good, colour: 'Blue' }).problem, /an answer from the list/);
  assert.match(read({ ...good, tags: 'Three' }).problem, /an answer from the list/);
  assert.match(read({ ...good, 'mail (optional)': 'nope' }).problem, /email/);
  assert.match(read({ ...good, Name: '' }).problem, /needs an answer/);
  assert.equal(formOf({ server: 'x', schema: { type: 'object', properties: {} } }), null);
});

await check('claude: an MCP server\'s form is a card, asked again when an answer is wrong', async () => {
  const s = new AgentSession({ cwd: '/tmp', mode: 'bypass' });
  const cards = [];
  s.on('permission', (p) => cards.push(p));
  const got = s.elicit({ serverName: 'docs', message: 'How many?', requestedSchema: { required: ['n'], properties: { n: { type: 'integer' } } } });
  assert.equal(cards[0].tool, 'AskUserQuestion');
  s.decide(cards[0].id, 'allow', { ...cards[0].input, answers: { n: 'lots' } });
  await sleep(5);
  assert.match(cards[1].input.note, /whole number\nHow many\?/);
  s.decide(cards[1].id, 'allow', { ...cards[1].input, answers: { n: '4' } });
  assert.deepEqual(await got, { action: 'accept', content: { n: 4 } });
});
await check('claude: a page is opened only once allowed, and a withdrawn card is told', async () => {
  const s = new AgentSession({ cwd: '/tmp', mode: 'ask' });
  const opened = [];
  let card;
  let decided;
  s.on('permission', (p) => { card = p; });
  s.on('open-url', (u) => opened.push(u));
  s.on('decided', (d) => { decided = d; });
  const url = 'https://example.com/sign-in';
  let got = s.elicit({ serverName: 'docs', mode: 'url', url });
  s.decide(card.id, 'deny');
  assert.equal((await got).action, 'decline');
  assert.deepEqual(opened, []);
  got = s.elicit({ serverName: 'docs', mode: 'url', url });
  s.decide(card.id, 'allow');
  assert.equal((await got).action, 'accept');
  assert.deepEqual(opened, [url]);
  const stop = new AbortController();
  got = s.elicit({ serverName: 'docs', message: 'Sure?' }, stop.signal);
  stop.abort();
  assert.equal((await got).action, 'decline');
  assert.deepEqual(decided, { id: card.id, decision: 'deny' });
});

/* A codex session on a stand-in app-server. */
async function codex({ alive = [], refuse = {}, mode = 'auto' } = {}) {
  const calls = [];
  const rpc = new EventEmitter();
  rpc.start = async () => ({});
  rpc.close = () => {};
  rpc.request = async (method, params) => {
    calls.push([method, params]);
    if (refuse[method]) throw new Error(refuse[method]);
    if (method === 'thread/start') return { thread: { id: 't1' }, model: 'm1' };
    if (method === 'thread/backgroundTerminals/list') return { data: alive.map((itemId) => ({ itemId, processId: `p-${itemId}` })) };
    if (method === 'thread/backgroundTerminals/terminate') return { terminated: true };
    if (method === 'turn/start' || method === 'review/start') return { turn: { id: 'turn1' } };
    return {};
  };
  const s = new CodexSession({ cwd: '/tmp', mode, server: () => rpc });
  const said = [];
  s.on('message', (m) => said.push(m));
  s.on('stderr', () => {});
  const cards = [];
  s.on('permission', (p) => cards.push(p));
  await s.start();
  const note = (m, p) => rpc.emit('notification', m, { threadId: 't1', turnId: 'turn1', ...p });
  const command = (id, rest = {}) => ({ type: 'commandExecution', id, command: "/bin/zsh -lc 'npm run dev'", commandActions: [{ type: 'unknown', command: 'npm run dev' }], cwd: '/tmp', processId: `p-${id}`, ...rest });
  const run = (id) => note('item/started', { item: command(id) });
  const out = (id, delta) => note('item/commandExecution/outputDelta', { itemId: id, delta });
  const end = (status = 'completed') => note('turn/completed', { turn: { id: 'turn1', status } });
  return { s, rpc, calls, said, cards, note, command, run, out, end };
}
const results = (said, id) => said.filter((m) => m.type === 'user' && m.message.content[0].tool_use_id === id).map((m) => m.message.content[0]);

await check('codex: the handshake asks for the calls codex keeps behind a flag', async () => {
  const bin = path.join(process.env.HOME, 'codex');
  fs.writeFileSync(bin, `#!${process.execPath}\nprocess.stdin.on('data', (d) => { const m = JSON.parse(d); process.stdout.write(JSON.stringify({ id: m.id, result: m.params }) + '\\n'); });\n`, { mode: 0o755 });
  const rpc = new AppServer({ bin, cwd: process.env.HOME });
  const got = await rpc.start({ clientInfo: { name: 'x' }, capabilities: { experimentalApi: true } });
  rpc.close();
  assert.deepEqual(got, { clientInfo: { name: 'x' }, capabilities: { experimentalApi: true } });
});
await check('codex: output goes out while the command runs, as one growing piece', async () => {
  const c = await codex();
  c.s.send('go');
  await sleep(5);
  c.run('c1');
  c.out('c1', 'one\n');
  c.out('c1', 'two\n');
  await sleep(200);
  c.out('c1', 'three\n');
  await sleep(200);
  assert.deepEqual(c.said.filter((m) => m.type === 'tool_output').map((m) => m.text), ['one\ntwo\n', 'one\ntwo\nthree\n']);
  c.out('c1', 'late\n');
  c.note('item/completed', { item: c.command('c1', { aggregatedOutput: 'all of it', exitCode: 0 }) });
  await sleep(200);
  assert.equal(c.said.filter((m) => m.type === 'tool_output').length, 2, 'nothing after the end');
  assert.equal(results(c.said, 'c1')[0].content, 'all of it');
});
await check('codex: a long output keeps its end, cut at a line', async () => {
  const c = await codex();
  c.run('c1');
  for (let i = 0; i < 9000; i += 1) c.out('c1', `line ${i}\n`);
  await sleep(200);
  const { text } = c.said.find((m) => m.type === 'tool_output');
  assert.ok(text.length <= 16 * 1024 && text.endsWith('line 8999\n') && /^line \d+\n/.test(text));
});
await check('codex: a command left running becomes a background shell, then ends', async () => {
  const c = await codex({ alive: ['dev'] });
  c.s.send('go');
  await sleep(5);
  c.run('dev');
  c.run('cut');
  c.out('dev', 'ready\n');
  c.end();
  await sleep(20);
  const started = c.said.find((m) => m.subtype === 'task_started');
  assert.deepEqual([started.task_id, started.tool_use_id, started.description], ['p-dev', 'dev', 'npm run dev']);
  assert.equal(results(c.said, 'dev')[0].is_error, false);
  assert.equal(results(c.said, 'cut')[0].content, 'interrupted');
  assert.ok(c.said.findIndex((m) => m.subtype === 'task_started') < c.said.findIndex((m) => m.type === 'result'), 'told before the turn ends');
  assert.equal(c.s.busy, false);
  assert.equal(c.s.working, true, 'the chat is not parked under it');
  c.out('dev', 'GET /\n');
  await sleep(200);
  assert.equal(c.said.findLast((m) => m.type === 'tool_output').text, 'ready\nGET /\n');
  assert.deepEqual(await c.s.stopTask('p-dev'), { ok: true });
  c.note('item/completed', { item: c.command('dev', { aggregatedOutput: null, exitCode: -1, status: 'failed' }) });
  assert.equal(c.said.find((m) => m.subtype === 'task_notification').status, 'stopped');
  assert.deepEqual(results(c.said, 'dev').at(-1), { type: 'tool_result', tool_use_id: 'dev', content: 'ready\nGET /\n', is_error: false });
  assert.equal(c.s.working, false);
  assert.match((await c.s.stopTask('p-dev')).error, /not running/);
});
await check('codex: one the model has moved on from is a background shell before the turn ends', async () => {
  const c = await codex({ alive: ['dev'] });
  c.s.send('go');
  await sleep(5);
  c.run('dev');
  c.note('item/started', { item: { type: 'agentMessage', id: 'm1', text: '' } });
  await sleep(10);
  c.end();
  await sleep(10);
  assert.equal(c.said.filter((m) => m.subtype === 'task_started').length, 1);
  assert.equal(c.said.filter((m) => m.type === 'result').length, 1);
});
await check('codex: one that cannot list its commands still ends the turn', async () => {
  const c = await codex({ refuse: { 'thread/backgroundTerminals/list': 'unknown method' } });
  c.s.send('go');
  await sleep(5);
  c.run('c1');
  c.end('interrupted');
  await sleep(10);
  assert.equal(results(c.said, 'c1')[0].content, 'interrupted');
  assert.equal(c.said.at(-1).type, 'result');
});
await check('codex: a review sets the mode first, hides the draft and shows what it found', async () => {
  const c = await codex({ mode: 'ask' });
  await c.s.setMode('plan');
  c.s.review('Review my changes', { type: 'uncommittedChanges' });
  assert.throws(() => c.s.review('again', { type: 'uncommittedChanges' }), /running/);
  await sleep(5);
  const at = (m) => c.calls.findIndex(([name]) => name === m);
  assert.ok(at('thread/settings/update') > 0 && at('thread/settings/update') < at('review/start'));
  assert.ok(c.calls[at('thread/settings/update')][1].sandboxPolicy, 'plan mode\'s sandbox goes with it');
  assert.deepEqual(c.calls[at('review/start')][1].target, { type: 'uncommittedChanges' });
  c.note('item/started', { item: { type: 'enteredReviewMode', id: 'e', review: 'current changes' } });
  c.note('item/agentMessage/delta', { itemId: 'd', delta: '{"findings"' });
  c.note('item/completed', { item: { type: 'agentMessage', id: 'd', text: '{"findings":[]}' } });
  c.note('item/completed', { item: { type: 'exitedReviewMode', id: 'x', review: 'Found it' } });
  c.note('item/completed', { item: { type: 'agentMessage', id: 'r', text: 'Found it' } });
  c.end();
  await sleep(5);
  const texts = c.said.filter((m) => m.type === 'assistant').flatMap((m) => m.message.content.map((b) => b.text));
  assert.deepEqual(texts, ['Found it']);
  assert.ok(!c.said.some((m) => m.type === 'stream_event'));
  assert.equal(c.s.busy, false);
});
await check('codex: a review that cannot start says so and frees the chat', async () => {
  const c = await codex({ refuse: { 'review/start': 'not a git repository' } });
  let err;
  c.s.on('error', (e) => { err = e; });
  c.s.review('Review', { type: 'uncommittedChanges' });
  await sleep(5);
  assert.equal(err, 'not a git repository');
  assert.equal(c.s.busy, false);
});
await check('codex: a warning is said once a chat, a setup warning once', async () => {
  const [a, b] = [await codex(), await codex()];
  for (const c of [a, b]) for (let i = 0; i < 2; i += 1) {
    c.note('warning', { message: 'metadata missing' });
    c.note('deprecationNotice', { summary: 'old flag', details: 'd' });
  }
  const texts = (c) => c.said.filter((m) => m.type === 'notice').map((m) => m.text);
  assert.deepEqual(texts(a), ['Codex: metadata missing', 'Codex: old flag']);
  assert.deepEqual(texts(b), ['Codex: metadata missing']);
  assert.ok(!('once' in a.said.find((m) => m.type === 'notice')));
});
await check('codex: an MCP form is asked even in Full bypass; a tool approval is not a form', async () => {
  const c = await codex({ mode: 'bypass' });
  const sent = [];
  const ask = (params) => c.rpc.emit('request', 'mcpServer/elicitation/request', { threadId: 't1', serverName: 'docs', mode: 'form', message: 'Which?', ...params }, (r) => sent.push(r));
  ask({ requestedSchema: { type: 'object', properties: {} } });
  assert.equal(sent.pop().action, 'accept');
  ask({ requestedSchema: { required: ['n'], properties: { n: { type: 'number' } } } });
  assert.equal(sent.length, 0);
  c.s.decide(c.cards[0].id, 'allow', { ...c.cards[0].input, answers: { n: 'x' } });
  assert.match(c.cards[1].input.note, /needs a number/);
  c.s.decide(c.cards[1].id, 'allow', { ...c.cards[1].input, answers: { n: '2.5' } });
  assert.deepEqual(sent.pop(), { action: 'accept', content: { n: 2.5 }, _meta: null });
  ask({ mode: 'url', url: 'https://example.com', requestedSchema: undefined });
  assert.equal(sent.length, 0, 'a page is never opened unasked');
  c.s.decide(c.cards[2].id, 'deny');
  assert.equal(sent.pop().action, 'decline');
});

await check('trace: what lands after a turn does not start the next one early', () => {
  let t = 1000;
  const tr = createTracer({ provider: 'codex', now: () => t });
  tr.feed({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } });
  tr.feed({ type: 'result', subtype: 'success' });
  t = 2000;
  for (const m of [{ type: 'prompt_suggestion' }, { type: 'notice' }, sys('task_notification'), { type: 'user', message: { content: [{ type: 'tool_result' }] } }]) assert.equal(tr.feed(m), null);
  t = 9000;
  tr.feed({ type: 'assistant', message: { content: [{ type: 'text', text: 'again' }] } });
  assert.equal(tr.feed({ type: 'result', subtype: 'success' }).started, 9000);
});
await check('next steps: the CLI\'s guess leads, but not over a failure', () => {
  const user = { kind: 'user' };
  const reply = { kind: 'assistant', text: 'Done.' };
  assert.equal(nextSteps([user, reply], { guess: 'now add tests' })[0].text, 'now add tests');
  assert.equal(nextSteps([user, reply, { kind: 'note', error: true }], { guess: 'x' })[0].text, 'Try that again');
});
await check('models: 5.6 needs the release that added it', () => {
  const has = (v) => modelsFor(v).filter((m) => /5-6$/.test(m.value)).map((m) => m.displayName);
  assert.deepEqual([has('2.1.353'), has('2.1.354')], [[], ['Sonnet 5.6', 'Opus 5.6']]);
  assert.deepEqual([settingsDelivery(null), settingsDelivery('2.1.326'), settingsDelivery('2.1.327')], ['argv', 'argv', 'initialize']);
});
fs.rmSync(process.env.HOME, { recursive: true, force: true });
process.exit(process.exitCode || 0);
