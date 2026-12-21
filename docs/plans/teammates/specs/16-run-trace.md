# Run trace

Every agent turn leaves a record of what happened in it: how long it took,
what it spent, each tool call with its duration and outcome, and why it
failed when it did. The person opens it from the turn's footer. Nothing new
is asked of any provider: the trace is built from the messages main already
receives from every session (`agent.on('message')` in `index.js`), which
Claude, codex and the ACP agents all emit in the SDK's shape.

## Data shape

```
Trace = {
  turn,                       // id, `<yyyymmdd>-<8 hex>`, the day it ended
  chat, session, provider, model,
  started, ended,             // epoch ms
  tokens: { in, out, cache }, // this turn's share
  ok,                         // false when the turn failed
  steps: [Step],
}
Step = { kind: 'tool' | 'text' | 'error', name, started, ended, ok, summary, detail? }
```

- `tool`: one per tool_use, opened when the call is announced and closed by
  its tool_result. `summary` is the call's one-line context (`toolSummary`),
  `detail` the result text when it failed. A call still open when the turn
  ends is closed as failed with "did not finish".
- `text`: one per non-empty text block. It starts where the step before it
  ended, so its length is the time the model spent before it said it.
- `error`: one when the turn fails, named by the error's kind (`auth`,
  `rate_limit`, `network`, `unknown`), its summary the message the chat shows.
  The kind comes from the result's own `turnError`, or for Claude from
  `classify.claude` over the assistant error and the rate limit event, as the
  window does it.
- `tokens`: `modelUsage` is cumulative per session, so a turn's share is the
  difference from the session's previous result. `in` is uncached input plus
  cache writes, `cache` the cache reads. Without `modelUsage` the result's
  own `usage` is used.
- `started` is the result's `ended - duration_ms` when the provider says it,
  else the first message of the turn.

Summaries and details are cut to 300 characters, so a 200-step turn stays a
line of a few tens of kilobytes.

## State

One tracer per session object, so a new session starts its token baseline at
zero. It is a two-state machine: idle until any message but a result arrives,
running until the result, which yields the Trace and goes back to idle.

## Storage

`<userData>/traces/<yyyymmdd>.jsonl`, one line per turn, appended with one
write, files 0600 in a 0700 folder. Appending needs no merge: any window may
write and no two write the same line. A line that does not parse is skipped.
Days older than 30 are deleted when the store opens. A turn is looked up by
its id, whose day names the file.

## Wiring

- `index.js`: one tracer per session in `ensureAgent`; a result message is
  forwarded with `traceId`; `trace:get` reads one record.
- The window keeps `traceId` on the turn's footer note. The footer shows
  `Trace`, which opens a sheet with the turn's totals and a step timeline;
  the failing step starts open.

## Checks

- `scripts/run-trace-check.mjs`: recorded event fixtures (Claude, codex, ACP
  shapes) into the tracer, the store's append, lookup, bad line and
  retention, and the 200-step timing (under 5 ms total).
- Live: a driven app plays a turn with two tool calls that ends in an error;
  the Trace sheet shows three steps with the error open.

## Network

None added.
