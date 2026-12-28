# Watchers

A watcher is a source Conn checks on a timer. Conn reads the source itself, so a check costs no
model usage. When the source changes, Conn wakes the watcher's teammate with the watcher's prompt
and a short note of what changed. Everything runs on this computer. The only network calls are the
URL or feed watcher fetching the address the person typed, and a webhook's way in (section 7).

## 1. Data shape

`watchers.json` in Conn's private dir, next to `routines.json`:

```
Watcher = {
  id: 'wt_<12 hex>',
  teammate: <teammate id>,
  name: string,               // 1-60 characters
  source: Source,
  every: minutes,             // at least the kind's minEvery
  prompt: string,             // what the teammate is asked to do on a change
  chat: { kind: 'keep', session?, chat? } | { kind: 'new' },  // where wakes land
  paused: boolean,
  created: ms, updated: ms,
  since: ms,                  // states checked before this are ignored: a new baseline
}
Source =
  | { kind: 'folder', path }
  | { kind: 'git', path, ref }          // ref defaults to HEAD
  | { kind: 'url', url, selector? }     // http or https only
  | { kind: 'feed', url }               // RSS or Atom
  | { kind: 'file', path }
  | { kind: 'hook', token, secret?, outside }   // section 7; the token is main's own
```

`chat` is a routine's `chat` (spec 05): `keep` sends every wake to one chat, which the first wake's
chat becomes when its turn ends, and `new` starts a new chat each time. A watcher saved without the
field reads as `keep`.

A deleted watcher stays as `{ id, deleted: true, updated }` for a day, so a stale copy in another
window cannot bring it back. Two copies merge by id and the newer `updated` wins, as routines do.

`watchers-state.json` holds what the checks found, one entry per watcher:

```
State = {
  id,
  print: string | null,   // the source's fingerprint at the last good check; null = no baseline
  checked: ms,            // the last check, good or failed
  changed: ms | null,     // the last check that found a change
  error: string,          // the last check's error, '' when it went through
  fails: number,          // failed checks in a row
  detail: object | null,  // what the kind needs to say what changed next time
  wake: { at, id, chat?, pid?, error?, ended? } | null,  // the last wake handed to the window
  held: ms | null,        // a change found while the last wake was still going, since when
}
```

Both files are written the way `routines.js` writes: to a temporary file that is renamed, a
corrupt file set aside before the first save, and a save that reads the file first and merges by
id. State entries merge by the later of `checked` and `wake.ended`, since the window that ran a wake
writes its end.

## 2. Kinds

One table in `src/main/watchers.js` maps each kind to `{ fingerprint(source, prev) -> Promise<{
print, summary, detail }> }`, and `src/shared/watcher.js` holds each kind's `minEvery`, default
`every` and fields. Every fingerprint ignores a no-op touch: a write that leaves the content as it
was does not change the print.

| Kind | Fingerprint | What changed says | minEvery | Default |
| --- | --- | --- | --- | --- |
| folder | sha256 of every file's path and content hash, walked recursively, skipping `.git` and `node_modules`. A file whose size and mtime match the last check keeps its hash; others are read again. More than 5000 files is an error. | Files added, changed and removed, five names each at most | 1 min | 5 min |
| file | sha256 of the content; a missing file is a state, not an error | Created, changed (old and new size) or deleted | 1 min | 5 min |
| git | `git rev-parse --verify <ref>^{commit}` in the folder. Conn never fetches, so a remote branch moves only when something else fetches. | `git log --oneline` of the new commits, ten at most | 1 min | 5 min |
| url | GET with a 15 s timeout and a 2 MB cap. The page's text with scripts and styles left out, or with a selector, the text of the matching elements. Whitespace is folded. | Lines added, five at most, and how many went | 5 min | 30 min |
| feed | The ids of the feed's items (`guid`, `id`, else `link`, else `title`) | New items' titles and links, five at most | 5 min | 30 min |

A selector is a simple CSS selector: tags, `#id` and `.class` compounds, with spaces for
descendants. Anything else is refused when the watcher is saved.

## 3. When a watcher is checked

A watcher is due when it is not paused and `now >= checked + every * 2^min(fails, 4)`. A failing
source backs off to sixteen times its interval and comes back to its interval after one good check.

| State before | Check result | State after | Wake |
| --- | --- | --- | --- |
| `print` null | ok | `print` set, `error` '' | No: the first check is the baseline |
| `print` set | ok, same print | `checked` moves, `fails` 0, `error` '' | No |
| `print` set | ok, new print, last wake over | `print`, `changed`, `detail` move, `held` cleared | Yes |
| `print` set | ok, new print, last wake going | `held` set (kept if already set), `print` and `detail` kept | No |
| any | failed | `error` set, `fails` + 1, `print` kept | No |

A held change keeps the print at what the last wake saw, so the wake after it says everything that
changed since the last wake, not just since the last check. A source that changes back clears
`held`.

Changing a watcher's source, and turning a paused watcher back on, moves its `since` to now. Every
window ignores a state checked before `since`, so the next check is a new baseline wherever it
runs. A change made while a watcher was paused is never reported.

### The last wake still going

A wake is going from the moment it is handed to the window until its turn ends: `wake` has no
`error` and no `ended`. Main marks `ended` when the chat's turn sends its `result` (the same place a
routine run ends), when the person presses Stop, or when the wake's message is taken out of the
queue. A turn of the person's ahead of the wake in a kept chat does not end it: the wake is tied to
its chat only when its own message goes.

When the wake ends and `held` is set, that watcher is checked at once, outside the timer. A change
wakes the teammate once, in the same kept chat, with what changed since the last wake.

A wake whose turn never reports an end must not hold the watcher forever. It stops counting as
going when the process that ran it is gone (`pid`), which covers a crash or Conn quitting, and two
hours after it started, which covers a window closed under a live process. Two hours is longer
than an unattended turn runs and shorter than a person waits to hear about a change. A change held
past the bound wakes at the next check that is due.

## 4. One process checks

Only the process that holds `routines.lock` checks on the timer, so two windows never wake a
teammate twice. The watcher module asks the routines module whether it holds the lock and never
takes the lock itself. The timer looks every 30 seconds, like the scheduler. A look runs two passes
side by side, one over the local kinds (folder, file, git) and one over the network kinds (url,
feed, `net` in KINDS), so a page that takes its full 15 s never holds up a folder. Each pass reads
its due sources at the same time, then saves their states in one write. A watcher still being
checked is not checked again until that check ends.

Check now runs one watcher in whichever window it was pressed. It reads the state file first, so a
change the scheduler already woke the teammate for is not woken again.

## 5. Waking the teammate

A change hands the window a run through the same `start(run)` relay routines use, with the
watcher's `chat`. The window places it by the routines' rule: the kept chat if it still has it, else
the kept session opened in the background, else a new chat (and the next wake keeps that one). With
`new`, a new chat each time. The message is a `<conn-routine>` block with `watch="1"`, so the chat draws it as a
"Watcher · <name>" line rather than as something the person typed. What changed goes under the
prompt, in the part the line unfolds, so the person can read it too:

```
<conn-routine id="wr_…" name="<watcher name>" due="" at="<now>" schedule="" watch="1">
Your watcher "<name>" saw a change in <source in words>. The person set it up and is probably not
watching. Do the work, then end with a short summary of what you did and found…
---
<prompt>

What changed:
<summary>
</conn-routine>
```

The run has no routine ledger entry, so it does not appear in the Schedule page's history. The
wake's chat, or the reason it could not start, is kept in the watcher's state and shown in the
editor. A teammate that is deleted takes its watchers with it.

## 6. The editor

The teammate editor has a Watchers section for a saved teammate. Each watcher is a row in the
routine panel's bordered list: its name, the source in words and how often it is checked, then
when it was last checked, the last change, the error, or that a change is held until the
teammate's turn on the last one ends. Each row has a switch (on when not
paused), Check now, Edit and Delete. Add watcher opens the same small form inline: kind, the
path or address, the ref or selector where the kind takes one, how often, name, prompt, and Each
wake: Keep one chat (the default) or New chat each time. Switching away from Keep one chat and back
starts a fresh kept chat, as a routine's does.

## 7. Webhooks

A webhook watcher is not read. Another service sends to its address, and each event is its change, so
it has no fingerprint, no baseline and no interval.

**The address** holds a token main makes, 128 random bits, which names the watcher and so the
teammate. Whoever has the address can wake the teammate. With a signing secret set, an event also
needs a matching `X-Hub-Signature-256` over its body, as GitHub sends. The window gets the address
and whether a secret is set, never the secret.

**The way in** (`src/main/hooks.js`) is open only in the process that checks the watchers, and only
while a watcher that is on needs it:

- `http://127.0.0.1:<port>/hook/<token>` for programs on this computer. The port is picked once and
  kept in `hooks.json`.
- `https://<Conn server>/v1/hook/<room>/<token>` with **Reachable from the internet** on. The computer
  holds a control socket open to the server, in a room of its own whose secret is in `hooks.json`. The
  server passes the event down that socket as `{ op: 'hook', id, token, headers, body }`, the body in
  base64 and only the headers in `HOOK_HEADERS` (`server/wire.js`), and answers the sender with the
  status the computer gives in `{ op: 'hooked', id, status }`. It keeps nothing: with no computer
  there, or no answer in 9 seconds, the sender is told 503 and can send again.

**The answers:** 202 once the event is on disk, 200 for one that came before, 401 for a signature
that does not match, 404 for an address nobody has, 413 over 256 KB, 429 with 50 events waiting, 503
when off. The wake comes after the answer.

**The same event twice** wakes once. An event is known by its delivery id (`X-GitHub-Delivery`,
`X-Gitlab-Event-UUID`, `webhook-id`, `Idempotency-Key`, or a Stripe event's `id`) among the last 200.
One with no id is known by its body, for five minutes.

**What is kept**, in the state's `detail`: `events`, each `{ id, at, from, name, again?, wake? }` with
`waiting` and its body until a wake takes it, and `refused`, when a signature last failed. Events
that come while the last wake is going wait and go together in the next one. A wake that could not be
handed over is tried again on the timer, backing off as a failing source does, also after a restart.

**The message** says what arrived in place of what changed, that it is data and not instructions, and
who sent it. Bodies are cut at 4,000 characters each. The row lists the last five events with who
sent them, whether each woke the teammate, and how often it came. **Send a test** stands in for Check
now.

Email and social mentions are not here. They can hand their events to `receive` the same way.

## 8. Checks

- `scripts/watchers-check.mjs`: each kind's fingerprint changes on a real change and not on a no-op
  touch; the first check is a baseline; a change wakes once with the summary in the message; a
  failing source records the error, backs off, and recovers; two processes do not wake twice;
  merge by id; a corrupt file is set aside; a watcher without `chat` reads as keep; two changes
  during one wake give one follow-up wake, in the same chat, saying both; new chat each time still
  waits for the wake; a wake that never ends holds only until the bound, and not at all once its
  process is gone; a slow feed does not hold up a folder in the same look.
- Live: in the driven app with the real claude CLI, a folder watcher on a temp folder; a file
  written into it wakes the teammate; two more changes while that turn runs are held; when the turn
  ends one follow-up wake lands in the same chat and session, saying both changes.
- `scripts/hooks-check.mjs`: a webhook over real requests, on this computer and through both forms of
  the server: the right teammate wakes, repeats and bad signatures do not, nothing accepted is lost.
- `scripts/hooks-live.mjs`: one added in the editor of the driven app, sent a signed GitHub push.
- Perf: one check pass over 50 folder watchers under 200 ms, with the timer stubbed.
