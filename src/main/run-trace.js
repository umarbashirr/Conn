'use strict';
/* The run trace (spec 16): what each agent turn did, built from the messages
   main already gets from every session. Claude, codex and the ACP agents all
   speak the SDK's shape (assistant tool_use, user tool_result, result), so
   one tracer reads them all and nothing new is asked of any provider.

   A tracer belongs to one session object: modelUsage is cumulative per
   session, so a turn's tokens are the difference from the previous result,
   and a new session starts that baseline over. It is idle until a message
   arrives and running until the result, which yields the Trace. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { classify } = require('../shared/turn-error');
const { toolSummary } = require('../shared/tool-summary');

const CUT = 300;
const KEEP_DAYS = 30;
const DAY_FILE = /^(\d{8})\.jsonl$/;
const ID = /^(\d{8})-[0-9a-f]{8}$/;

const cut = (s) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > CUT ? `${t.slice(0, CUT - 1)}…` : t;
};
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n') : '');

const TOKENS = { in: ['inputTokens', 'cacheCreationInputTokens'], out: ['outputTokens'], cache: ['cacheReadInputTokens'] };
function totalsOf(modelUsage) {
  const out = { in: 0, out: 0, cache: 0 };
  for (const m of Object.values(modelUsage || {})) {
    for (const [k, keys] of Object.entries(TOKENS)) for (const key of keys) out[k] += Number(m?.[key]) || 0;
  }
  return out;
}
const fromApi = (u = {}) => ({
  in: (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0),
  out: Number(u.output_tokens) || 0,
  cache: Number(u.cache_read_input_tokens) || 0,
});

/* Why the turn failed, as the window words it: the result's own turnError
   (codex, ACP), or Claude's, worked out from the assistant error and the
   rate limit event that came before the result. */
function errorOf(result, provider, failure) {
  if (result.turnError) return result.turnError;
  if (!provider || provider === 'claude') return classify.claude({ ...failure, result });
  return classify.stopped(provider, result.subtype);
}

const AFTER_TURN = new Set(['tool_output', 'notice', 'prompt_suggestion']);
const afterTurn = (msg) => AFTER_TURN.has(msg.type)
  || (msg.type === 'system' && /^task_|^background_tasks/.test(msg.subtype || ''))
  || (msg.type === 'user' && Array.isArray(msg.message?.content) && msg.message.content.length > 0
    && msg.message.content.every((b) => b?.type === 'tool_result'));

/* `model` is the session's model now, or a function that says it: a picker
   switch mid-session changes it without a new init message. */
function createTracer({ chat, provider, model = null, session = () => null, now = Date.now, newId } = {}) {
  let turn = null;
  let base = { in: 0, out: 0, cache: 0 };
  let started = null;
  const modelNow = () => (typeof model === 'function' ? model() : model) || started;
  const id = newId || ((at) => `${dayOf(at)}-${crypto.randomBytes(4).toString('hex')}`);

  const begin = (at) => ({ first: at, mark: at, steps: [], open: new Map(), failure: {} });

  function end(result, at) {
    const t = turn;
    turn = null;
    for (const s of t.open.values()) Object.assign(s, { ended: at, ok: false, detail: 'did not finish' });
    const failed = result.is_error === true || (!!result.subtype && result.subtype !== 'success');
    const err = failed ? errorOf(result, provider, t.failure) : null;
    if (err) {
      t.steps.push({ kind: 'error', name: err.kind || 'unknown', started: t.mark, ended: at, ok: false, summary: cut(err.message), ...(err.detail && { detail: cut(err.detail) }) });
    }
    let tokens;
    if (result.modelUsage) {
      const total = totalsOf(result.modelUsage);
      tokens = { in: Math.max(0, total.in - base.in), out: Math.max(0, total.out - base.out), cache: Math.max(0, total.cache - base.cache) };
      base = total;
    } else tokens = fromApi(result.usage);
    const ms = Number(result.duration_ms);
    const answered = Object.keys(result.modelUsage || {})[0];
    return {
      turn: id(at),
      chat,
      session: session() || null,
      provider: provider || null,
      model: modelNow() || answered || null,
      started: ms > 0 ? Math.min(t.first, at - ms) : t.first,
      ended: at,
      tokens,
      ok: !failed,
      ...(err && { error: { kind: err.kind || 'unknown', message: cut(err.message), ...(err.detail && { detail: cut(err.detail) }), ...(err.retryAt && { retryAt: err.retryAt }) } }),
      steps: t.steps,
    };
  }

  function assistant(msg, at) {
    if (msg.error) turn.failure = { ...turn.failure, error: msg.error, text: textOf(msg.message?.content) };
    for (const b of msg.message?.content || []) {
      if (b?.type === 'tool_use' && b.id && !turn.open.has(b.id)) {
        const step = { kind: 'tool', name: String(b.name || 'tool'), started: at, ended: null, ok: null, summary: cut(toolSummary(b.name, b.input || {})) };
        turn.steps.push(step);
        turn.open.set(b.id, step);
      } else if (b?.type === 'text' && !msg.error && String(b.text || '').trim()) {
        turn.steps.push({ kind: 'text', name: 'reply', started: turn.mark, ended: at, ok: true, summary: cut(b.text) });
        turn.mark = at;
      }
    }
  }

  function toolResults(msg, at) {
    for (const b of Array.isArray(msg.message?.content) ? msg.message.content : []) {
      if (b?.type !== 'tool_result') continue;
      const step = turn.open.get(b.tool_use_id);
      if (!step) continue;
      turn.open.delete(b.tool_use_id);
      step.ended = at;
      step.ok = !b.is_error;
      if (b.is_error) step.detail = cut(textOf(b.content));
      turn.mark = at;
    }
  }

  /* Feeds one message; a result yields the finished Trace, anything else null. */
  function feed(msg) {
    if (!msg || typeof msg !== 'object') return null;
    // Work left in the background still reports after its turn has ended, and
    // none of that is the start of the next one.
    if (!turn && afterTurn(msg)) return null;
    const at = now();
    if (msg.type === 'system' && msg.subtype === 'init' && msg.model) started = msg.model;
    turn ||= begin(at);
    if (msg.type === 'result') return end(msg, at);
    if (msg.type === 'assistant') assistant(msg, at);
    else if (msg.type === 'user') toolResults(msg, at);
    else if (msg.type === 'rate_limit_event' && msg.rate_limit_info) turn.failure = { ...turn.failure, limit: msg.rate_limit_info };
    return null;
  }

  return { feed };
}

/* One file per day, appended to with one write, so windows never merge. */
function createTraceStore(dir, { now = Date.now, keepDays = KEEP_DAYS } = {}) {
  const folder = path.join(dir, 'traces');
  try {
    const oldest = dayOf(now() - keepDays * 24 * 60 * 60 * 1000);
    for (const name of fs.readdirSync(folder)) {
      const m = DAY_FILE.exec(name);
      if (m && m[1] < oldest) fs.rmSync(path.join(folder, name), { force: true });
    }
  } catch {}

  function append(trace) {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(folder, `${trace.turn.slice(0, 8)}.jsonl`), `${JSON.stringify(trace)}\n`, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  function get(id) {
    const m = ID.exec(String(id || ''));
    if (!m) return null;
    let text;
    try { text = fs.readFileSync(path.join(folder, `${m[1]}.jsonl`), 'utf8'); } catch { return null; }
    for (const line of text.split('\n').reverse()) {
      if (!line.includes(id)) continue;
      try {
        const t = JSON.parse(line);
        if (t?.turn === id) return t;
      } catch {}
    }
    return null;
  }

  return { append, get, folder };
}

module.exports = { createTracer, createTraceStore };
