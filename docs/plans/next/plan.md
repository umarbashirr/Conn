# Next: watchers, approval rules, run trace, bot mode, phone link encryption

Goal: build the five open roadmap items that keep everything on the person's computer. Nothing here
uses a hosted relay, a push service or a cloud agent.

## What changes

| PR | Change | Branch | Base | Owner |
| --- | --- | --- | --- | --- |
| P1 | Phone link frames are encrypted with a key from the pairing QR code; the token never crosses the network | `feat/phone-link-sealed` | main | agent P1 |
| P2 | Watchers: Conn checks a source on a timer at no usage cost and wakes a teammate when it changes | `feat/watchers` | main | agent P2 |
| P3 | Approval rules for app actions: Always ask / Allow without asking, per teammate and app (issue #139) | `feat/app-approval-rules` | main | agent P3 |
| P4a | Run trace: a timeline per turn (duration, tokens, tool calls, errors) | `feat/run-trace` | main | agent P4 |
| P4b | Backup models: a teammate falls back to its next model when one is unavailable | `feat/backup-models` | `feat/run-trace` | agent P4 |
| P5 | Bot mode: a teammate uses only Conn's tools, apps and skills, not the CLI's own | `feat/bot-mode` | main | agent P5 |

Out of scope, because each needs a third party or a machine other than this one: phone push
through FCM, the VPS mode (phase 13). Shared connections (issue #140) stays open.

## Dependency graph

- P1, P2, P3, P4a and P5 are independent and branch from main.
- P4b stacks on P4a: it reads the turn's error from the trace record to decide to fall back.
- Shared files, rebased at landing in the order below: `src/main/index.js` (IPC wiring only),
  `src/renderer/ui/components/teammate-editor.jsx` (P2, P3, P4b, P5 each add one section), and
  `src/main/agent.js` (P3, P4a, P5). Each PR adds its own module and keeps its edits to these files to
  wiring, so a rebase is a few lines. No PR reformats or moves code in a shared file.
- Landing order: P1, P4a, P2, P3, P5, P4b.

Files each PR owns (new unless marked):

- P1: `src/main/mobile-gate.js` (edit), `src/shared/phone-seal.js`, `mobile/src/` link client (edit),
  `docs/plans/phone/protocol.md` (edit), `scripts/phone-seal-check.mjs`.
- P2: `src/main/watchers.js`, `src/shared/watcher.js`, `src/renderer/ui/components/watcher-*.jsx`,
  `scripts/watchers-check.mjs`, `docs/plans/teammates/specs/14-watchers.md`.
- P3: `src/main/app-approvals.js`, `src/shared/app-approval.js`, approval card wiring,
  `scripts/app-approvals-check.mjs`, `docs/plans/teammates/specs/15-approval-rules.md`.
- P4a: `src/main/run-trace.js`, `src/renderer/ui/components/run-trace.jsx`,
  `scripts/run-trace-check.mjs`, `docs/plans/teammates/specs/16-run-trace.md`.
- P4b: `src/main/backup-models.js`, `scripts/backup-models-check.mjs`, spec section in 16.
- P5: `src/shared/bot-mode.js`, agent start options (edit), `scripts/bot-mode-check.mjs`,
  `docs/plans/teammates/specs/17-bot-mode.md`.

## Rules every PR follows

- Spec first, in `docs/plans/teammates/specs/`, as the first commit.
- Name the data shape before logic. State as a table or state machine, not scattered flags.
- Tests are `scripts/*-check.mjs` (plain node, exit 1 on failure), like the existing ones.
- Live proof through `.claude/skills/verify/drive.mjs` with `--xvfb`, on a throwaway HOME. Never the
  real `~/.conn`, real accounts, or a real phone.
- Files on disk are written the way `routines.js` does it: atomic rename, corrupt file set aside,
  merge by id because any window may write.
- House style from `docs/plans/teammates/plan.md` ("How we work").
- Nothing new leaves the machine. Each PR's Blast Radius says what network calls it adds (target: none,
  except P2's URL/feed watcher fetching the address the person typed).

## P1: phone link encryption

- [ ] Depends on: nothing.
- [ ] Data shape: `Sealed = { op: 'sealed', n: base64 nonce(24), c: base64 ciphertext }`. Key =
  HKDF-SHA256(token, salt "conn-phone-link v2"). XSalsa20-Poly1305 (tweetnacl `secretbox`) on both
  ends, pure JS so the Expo app needs no native module. Auth becomes a challenge: the desktop sends a
  random nonce in clear, the phone answers with the first sealed frame; a frame that fails to open
  closes `4001 auth`. The token is never sent.
- [ ] Nonces: random 24 bytes per frame; replay of an old frame is refused by a per-connection
  counter inside the sealed body.
- [ ] Converge: protocol v2 only. The 0.2.0 phone app gets a clear "update the app" close reason
  (`4003 upgrade`) rather than a plaintext fallback.
- [ ] Result: `tcpdump` / a raw `ws` listener on the link shows no token and no chat text.
- [ ] Unit: `scripts/phone-seal-check.mjs`: round trip, wrong key, tampered byte, replayed frame,
  old client gets 4003.
- [ ] Live: a node client that plays the phone pairs from a real ticket, reads `team`, sends a message
  that lands in a chat in the driven app; a capture of the socket bytes contains neither the token
  nor the message text.
- [ ] Mobile: `npx tsc --noEmit` in `mobile/` passes; the link client uses the same `phone-seal` code.
- [ ] Perf: a 1 MB frame seals and opens in under 50 ms on this machine (baseline: plaintext send).

## P2: watchers

- [ ] Depends on: nothing.
- [ ] Data shape: `Watcher = { id, teammate, name, source, every, prompt, paused, created }` where
  `source` is a tagged union: `{ kind: 'folder', path }`, `{ kind: 'git', path, ref }`,
  `{ kind: 'url', url, selector? }`, `{ kind: 'feed', url }`, `{ kind: 'file', path }`. A registry
  table maps each kind to `{ fingerprint(source) -> Promise<{ print, summary }>, minEvery }`. State
  per watcher lives in `watchers-state.json`: `{ id, print, checked, changed, error }`.
- [ ] One process checks: reuse the routines lock so two windows never wake a teammate twice.
- [ ] On a change: hand the teammate a message through the same `start(run)` path routines use, with
  the prompt plus a short "what changed" summary. The first check only records a baseline.
- [ ] UI: a Watchers section in the teammate editor and the routine panel's style for listing them.
- [ ] Unit: `scripts/watchers-check.mjs`: each kind's fingerprint changes on a real change and not
  on a no-op touch; first check is a baseline; a failing source records the error and backs off.
- [ ] Live: in the driven app, add a folder watcher on a temp folder, write a file, the teammate's
  chat gets the wake message within one interval.
- [ ] Perf: one check pass over 50 watchers (local kinds) under 200 ms, measured with the timer
  stubbed.

## P3: approval rules for app actions

- [ ] Depends on: nothing.
- [ ] Data shape: `Rule = { teammate, app, action, decision: 'ask' | 'allow' }` kept in
  `app-approvals.json`, keyed `${teammate}:${app}:${action}`. Default per action comes from the app's
  tool table (`src/shared/github-tool.js`, `gmail-tool.js`): reads default `allow`, anything that
  writes defaults `ask`.
- [ ] Enforcement in main, at the one place app tools are called (`agent.js` `appReads` and the
  ACP/codex equivalents), before the call reaches the app. `ask` raises a Conn action card and waits;
  deny returns a refusal to the agent and never calls the app.
- [ ] UI: per-teammate list under the app's access settings; the card's "Always allow" writes a rule.
- [ ] Unit: `scripts/app-approvals-check.mjs` with a stub app that records calls: denied action never
  recorded, allowed action recorded once, rule change applies to the next call.
- [ ] Live: driven app, a teammate with GitHub (stub vault entry) asks to list issues with the rule
  on `ask`; the card shows, Deny returns the refusal text in the chat.

## P4a: run trace

- [ ] Depends on: nothing.
- [ ] Data shape: `Trace = { turn, chat, started, ended, model, tokens: { in, out, cache }, steps:
  [{ kind: 'tool' | 'text' | 'error', name, started, ended, ok, summary }] }`, one JSONL line per
  turn in the private dir, built from the events `agent.js` already emits. No new provider calls.
- [ ] UI: a "Trace" view from a turn's footer: a step timeline with durations and the failing step
  opened.
- [ ] Unit: `scripts/run-trace-check.mjs` feeds recorded event fixtures and checks the trace.
- [ ] Live: driven app, a fake turn with two tool calls and one error; the Trace view shows three
  steps with the error opened.
- [ ] Perf: recording a 200-step turn adds under 5 ms total to the turn.

## P4b: backup models

- [ ] Depends on: P4a.
- [ ] Data shape: teammate gets `models: [{ provider, model }]`, ordered; `model` stays as the first
  entry for old files (read-time migration, no rewrite).
- [ ] Falls back only on errors classed as unavailable (overloaded, rate limited, CLI missing, not
  signed in), never on a refusal or a tool error. The classifier is a table, tested.
- [ ] The chat says which model answered; the trace records the fallback.
- [ ] Unit + live as above with a stub agent that fails the first model.

## P5: bot mode

- [ ] Depends on: nothing.
- [ ] Data shape: teammate `bot: boolean`. When on, the session starts with the CLI's own MCP
  servers, skills, plugins and slash commands off (`mcpOff`, `skills`, `plugins` options that
  `agent.js` already takes, plus the ACP and codex equivalents), and Conn's tools, apps and Conn
  skills on.
- [ ] A table per provider says how each is switched off; a provider that cannot switch one off says
  so in the editor instead of pretending.
- [ ] Unit: `scripts/bot-mode-check.mjs` checks the start options per provider.
- [ ] Live: driven app with `--claude`, a bot teammate's session lists no user MCP server and no user
  skill; a non-bot teammate still does.

## Verification still open after all PRs

- P1 on a real phone needs a rebuilt APK; the plan proves it with a node client playing the phone.
- P5 for Codex, Cursor, Grok, OpenCode and Copilot is proven by start options only, not live turns.
