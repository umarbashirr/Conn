#!/usr/bin/env node
/* A stand-in for the OpenAI Responses API, so the real codex CLI can run a turn
   without an account. Point codex at it with a custom model provider in
   $CODEX_HOME/config.toml (see handoff-switch-e2e-repro.mjs). Every request body
   is appended to the log file named by the first argument, one JSON object per
   line, so a test can read exactly what codex was handed. Each turn answers
   `codex heard: <last line of the last user message>`. Prints `port <n>`.
   FAKE_FAIL_ONCE names a file: the first turn naming fail-once-token fails.

   A message whose last line is `codex-read <json>` makes the turn call
   conn_thread_read the way a codex model in code mode does: one `exec` call
   whose JavaScript awaits tools.mcp__conn__conn_thread_read(<json>) and
   returns what it got. The next request carries that output back, and the
   turn ends `codex read: <the tool's answer>`. `codex-call <name> <json>`
   calls any other of Conn's tools the same way.

   Each POST's log line also has `seen`: the handoffs its input holds as
   injected items and whether one was pasted into the user turn (handoffsIn). */
import fs from 'node:fs';
import http from 'node:http';

const LOG = process.argv[2] || '/tmp/fake-responses.jsonl';
const J = JSON.stringify;

const userText = (input) => {
  const users = (Array.isArray(input) ? input : []).filter((m) => m?.role === 'user');
  const last = users.at(-1);
  const parts = Array.isArray(last?.content) ? last.content : [];
  return parts.filter((p) => p?.type === 'input_text').map((p) => p.text || '').join('\n');
};

/* What a request's input holds of Conn's handoffs, logged as `seen` beside its
   body: every handoff handed over as thread items, as the messages it came in
   (role and text, one per message, from its delivery="injected" header to its
   closing tag), and whether the newest user message has a handoff pasted into
   it, with the delivery its tag names. */
const textIn = (m) => (Array.isArray(m?.content) ? m.content.map((c) => c?.text || '').join('') : '');
function handoffsIn(input) {
  const msgs = (Array.isArray(input) ? input : []).filter((m) => m?.type === 'message' || m?.role);
  const injected = [];
  let block = null;
  let lastBlockEnd = -1;
  msgs.forEach((m, i) => {
    const t = textIn(m);
    if (/^\s*<conn-handoff[^>]*\bdelivery="injected"/.test(t)) block = [{ role: m.role, text: t }];
    else if (block) {
      block.push({ role: m.role, text: t });
      if (t.trim() === '</conn-handoff>') { injected.push(block); block = null; lastBlockEnd = i; }
    }
  });
  const lastAt = msgs.findLastIndex((m) => m.role === 'user');
  const lastText = textIn(msgs[lastAt]);
  const pasted = /<conn-handoff/.test(lastText) && !/^\s*<conn-handoff[^>]*\bdelivery="injected"/.test(lastText);
  // What this user turn was handed, read the way a pasted handoff reads: the
  // block injected just ahead of it, if one was, then the message.
  const ahead = lastAt >= 0 && lastBlockEnd === lastAt - 1 ? injected.at(-1) : null;
  const handed = ahead ? `${ahead.map((x) => x.text).join('\n')}\n\nUser message:\n${lastText}` : lastText;
  return { injected, pasted, pastedDelivery: pasted ? (/delivery="([^"]+)"/.exec(lastText)?.[1] || 'inline') : null, user: lastText, handed, injectedAhead: !!ahead };
}

let n = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let o = {};
    try { o = JSON.parse(body || '{}'); } catch {}
    fs.appendFileSync(LOG, `${J({ at: Date.now(), method: req.method, url: req.url, body: o, ...(req.method === 'POST' && { seen: handoffsIn(o.input) }) })}\n`);
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(J({ data: [], models: [] }));
      return;
    }
    // A turn naming fail-once-token fails the first time it is seen, while the
    // file FAKE_FAIL_ONCE names does not exist yet, to make a turn to retry.
    const once = process.env.FAKE_FAIL_ONCE;
    if (once && userText(o.input).includes('fail-once-token') && !fs.existsSync(once)) {
      fs.writeFileSync(once, 'failed');
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(J({ error: { message: 'the stand-in failed this turn on purpose', type: 'server_error' } }));
      return;
    }
    const said = userText(o.input).trim().split('\n').at(-1) || '';
    const input = Array.isArray(o.input) ? o.input : [];
    const outputs = input.filter((m) => m?.type === 'custom_tool_call_output' || m?.type === 'function_call_output');
    const lastUser = input.map((m, i) => (m?.role === 'user' ? i : -1)).filter((i) => i >= 0).at(-1) ?? -1;
    const answered = input.some((m, i) => i > lastUser && (m?.type === 'custom_tool_call_output' || m?.type === 'function_call_output'));
    const ask = /^codex-(?:read|call (\w+)) (\{.*\})$/.exec(said);
    if (ask && !answered) {
      const id = `resp_${++n}`;
      const callId = `call_${n}`;
      const js = `const r = await tools.mcp__conn__${ask[1] || 'conn_thread_read'}(${ask[2]});\ntext(typeof r === 'string' ? r : (r && r.content ? r.content.map((c) => c.text || '').join('\\n') : JSON.stringify(r)));`;
      const item = { type: 'custom_tool_call', id: `ctc_${n}`, call_id: callId, name: 'exec', input: js, status: 'completed' };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${J({ type, ...data })}\n\n`);
      ev('response.created', { response: { id } });
      ev('response.output_item.added', { output_index: 0, item: { ...item, input: '' } });
      ev('response.output_item.done', { output_index: 0, item });
      ev('response.completed', { response: { id, usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1010 } } });
      res.end();
      return;
    }
    const got = answered ? outputs.at(-1) : null;
    const gotText = got ? (typeof got.output === 'string' ? got.output : J(got.output)) : '';
    const text = got ? `codex read: ${gotText}` : `codex heard: ${said}`;
    const id = `resp_${++n}`;
    const msgId = `msg_${n}`;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const ev = (type, data) => res.write(`event: ${type}\ndata: ${J({ type, ...data })}\n\n`);
    ev('response.created', { response: { id } });
    const item = { type: 'message', role: 'assistant', id: msgId, content: [{ type: 'output_text', text, annotations: [] }] };
    ev('response.output_item.added', { output_index: 0, item: { ...item, content: [] } });
    ev('response.output_text.delta', { output_index: 0, content_index: 0, item_id: msgId, delta: text });
    ev('response.output_item.done', { output_index: 0, item });
    ev('response.completed', {
      response: {
        id,
        usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1010 },
      },
    });
    res.end();
  });
});
server.listen(Number(process.argv[3] || 0), '127.0.0.1', () => {
  console.log(`port ${server.address().port}`);
});
