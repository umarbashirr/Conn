# Watchers

A watcher is a source Conn checks on a timer. Conn reads the source itself, so a check costs no
model usage. When the source changes, Conn wakes the watcher's teammate with the watcher's prompt
and a short note of what changed. Everything runs on this computer. The only network call is the
URL or feed watcher fetching the address the person typed.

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
```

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
  wake: { at, id, chat?, error? } | null,  // the last wake handed to the window
}
```

Both files are written the way `routines.js` writes: to a temporary file that is renamed, a
corrupt file set aside before the first save, and a save that reads the file first and merges by
id. State entries merge by the newer `checked`.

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
| `print` set | ok, new print | `print`, `changed`, `detail` move | Yes |
| any | failed | `error` set, `fails` + 1, `print` kept | No |

Changing a watcher's source, and turning a paused watcher back on, moves its `since` to now. Every
window ignores a state checked before `since`, so the next check is a new baseline wherever it
runs. A change made while a watcher was paused is never reported.

## 4. One process checks

Only the process that holds `routines.lock` checks on the timer, so two windows never wake a
teammate twice. The watcher module asks the routines module whether it holds the lock and never
takes the lock itself. The timer looks every 30 seconds, like the scheduler. A pass reads every due
source at the same time, then saves all their states in one write. A watcher still being checked is
not checked again until that check ends.

Check now runs one watcher in whichever window it was pressed. It reads the state file first, so a
change the scheduler already woke the teammate for is not woken again.

## 5. Waking the teammate

A change hands the window a run through the same `start(run)` relay routines use, with a new chat
each time. The message is a `<conn-routine>` block with `watch="1"`, so the chat draws it as a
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
when it was last checked, the last change, or the error. Each row has a switch (on when not
paused), Check now, Edit and Delete. Add watcher opens the same small form inline: kind, the
path or address, the ref or selector where the kind takes one, how often, name and prompt.

## 7. Checks

- `scripts/watchers-check.mjs`: each kind's fingerprint changes on a real change and not on a no-op
  touch; the first check is a baseline; a change wakes once with the summary in the message; a
  failing source records the error, backs off, and recovers; two processes do not wake twice;
  merge by id; a corrupt file is set aside.
- Live: in the driven app, a folder watcher on a temp folder; a file written into it; the
  teammate's chat gets the wake message within one interval.
- Perf: one check pass over 50 folder watchers under 200 ms, with the timer stubbed.
