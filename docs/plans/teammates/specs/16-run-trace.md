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

## Backup models

A teammate can name models to fall back on. When its model is unavailable,
the turn is sent again on the next one, and the chat says which model
answers.

### Data shape

```
teammate.models = [{ provider, model }, ...]   // ordered, first is the teammate's own
```

The first entry is always the teammate's `provider` and `model`, which stay
the fields every older reader uses. A file from before this has no `models`;
it is read as the one entry those fields make, and nothing is rewritten. The
rest are the backups, at most four, an entry equal to an earlier one dropped.

### When it falls back

Only on an error that says the model cannot be reached at all, never on a
refusal, a tool error or a turn the person stopped. The classifier is a table
of `{ reason, test(error) }` rows over the trace's error (`kind`, `message`,
`detail`):

| reason | matches |
| --- | --- |
| `not_signed_in` | kind `auth` |
| `rate_limited` | kind `rate_limit` |
| `overloaded` | overloaded, 529, 503, "at capacity", "temporarily unavailable" |
| `cli_missing` | "No <cli> on your PATH", not installed, ENOENT, command not found |

The next model is the entry after the chat's current choice in the list. A
chat whose choice is not in the list (the person picked another model) does
not fall back, and the last entry has nowhere to go, so a chain ends.

A chat on Default counts as the list's Default entry even after its session
names the model Default turned out to be (`listedModelOf` in `chat-prefs.js`).

### Automatic backup

`teammate.autoBackup` (boolean, off when the file says nothing, because the
chat so far goes to another company's agent). When it is on and the list has
no next model, or the chat's choice is not in the list, `autoModel` picks
another agent:

- It must be installed, `ready`, not out of reach lately, and not have a
  whole-plan window (five-hour, weekly, Codex primary or secondary) at 100%.
  Paid extra usage does not count as plan left.
- Best first: OpenCode after the rest, an account Conn can see before one it
  cannot, then the plan with the most left. An unknown plan counts as half used.
- The model is the teammate's own entry for that agent if it has one, else
  the one the person last used there, else the first the picker shows.

`createOutages` keeps the agents that failed, in memory: until the limit's
reset time or at least 30 minutes for a rate limit, 10 minutes otherwise. A
turn that works clears it. A chain so ends once every agent has been tried.

### Wiring

- Main decides: the turn's trace gets `fallback: { from, to, reason }`, and
  `agent:fallback` goes to the window after the failing result. A session
  that could not start (CLI missing) is decided in `deliverTurn` the same way,
  without a trace, since no turn ran.
- The window does: once the chat is idle it switches the chat to the backup
  with the model picker's own path (a switch across CLIs is a handoff, as
  when the person picks it), adds a line naming the unavailable model, the
  reason and the model now answering, and sends the last message again.
- The editor's Backup models section lists the backups in order, with add,
  remove and move up.

### Checks

- `scripts/backup-models-check.mjs`: the classifier table row by row (refusal,
  tool error, stop and network do not fall back), the next model along a
  chain and at its end, the read-time migration, and a stub session that
  fails on its first model and answers on the second.
- Live: a teammate with a backup, a fake turn that fails rate limited; the
  chat switches to the backup, says so, sends again, and the failed turn's
  trace names the fallback.
