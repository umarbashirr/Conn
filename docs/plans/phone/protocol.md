# Phone link protocol

The WebSocket between the phone and Conn's desktop (`src/main/mobile-gate.js`). One phone at a time; a second connection replaces the first (close `4000 replaced`). Every frame is one JSON object as text. Binary frames close with `4002 text`, unparseable ones with `4002 json`.

Version 2 of the link: after one clear `hello`, every frame in both directions is sealed with a key only the phone and the desktop hold (see [Sealing](#sealing)). The token in the pairing code never crosses the network, and nobody else on the Wi-Fi can read the chats or the team view. The ops below are the frames inside the seal. A frame inside the seal is at most 1 MB (`MAX_FRAME_BYTES`); the sealed frame on the wire is about a third bigger (`MAX_SEALED_BYTES`).

Inside the seal the ops are version 1 of the team view, unchanged from the 0.2.0 app; new fields are only ever added. A client ignores keys and `op`s it does not know.

## Conventions

- **Strict keys.** Every op from the phone lists the keys it may carry. Any other key, a wrong type or a missing required field is refused with `error: "bad <op>"`.
- **Nonce.** New ops require `nonce` (non-empty string); the ack carries it back. Ops that change something (`answer`, `run`, `dismiss`) remember the last 64 acks by nonce: sending the same nonce again returns the first ack and does nothing twice. A repeat that arrives while the first is still in flight gets no second ack.
- **Errors.** Every ack is either `ok: true` plus its fields, or `error: string` (a sentence for a person, or `bad <op>` for a malformed frame) plus the fields that identify what it was about. `{ "op": "ack", "error": "unknown op" }` for an unknown op, `{ "op": "ack", "error": "bad frame" }` for a frame that is not an object with a string `op`.
- **Chat names.** A chat the phone started is named by the key the phone gave it (`chat` in `send`). Every other chat is `h:<provider>:<session>`, where `session` is the chat's first session id (a chat that switched agent keeps its first one). Use the name as given; `decide` and `send` accept it.
- **Times** are epoch milliseconds.

## Sealing

Both ends run the same code, `src/shared/phone-seal.js`: pure JavaScript (`@noble/ciphers`, `@noble/hashes`), so the Expo app needs no native module. Electron's BoringSSL offers neither XSalsa20 nor ChaCha20-Poly1305, so the desktop runs the JavaScript cipher too.

**Frame on the wire.** `{ "op": "sealed", "n": "<nonce>", "c": "<box>" }`. `n` is 24 bytes, base64. `c` is XSalsa20-Poly1305 of the body (NaCl `secretbox`: the 16-byte tag then the ciphertext), base64. The body is UTF-8 JSON `{ "s": <count>, "f": <frame> }`: `f` is one of the frames in this document and `s` counts that sender's frames on this connection from 0.

**Key.** One per connection: `HKDF-SHA256(ikm = the token as UTF-8, salt = "conn-phone-link v2", info = hello nonce ‖ first nonce, 32 bytes)`. The hello nonce comes from the desktop, the first nonce from the phone, so neither end can make the other reuse an old key: a frame recorded on an earlier connection does not open on this one.

**Nonces.** Every frame gets 24 fresh random bytes. The desktop takes them from the system's random source. React Native has no `crypto.getRandomValues`, so the phone uses it where the runtime has it and otherwise a SHA-512 generator seeded from the clock and `Math.random` with a counter: its nonces need to be unique under one key, not secret, and the key already carries the desktop's random hello.

**Replay.** Each end expects the next `s` from the other. A frame with any other count, one that does not open, or a clear frame after the hello closes the link `4001 auth`.

**What crosses the network in the clear:** the `hello` nonce, each frame's nonce, frame sizes and timing. Not the token, not a chat, not a name.

## Connecting

### `hello` (desktop to phone, clear)

The desktop's first frame on every connection.

```json
{ "op": "hello", "v": 2, "n": "q3J0…" }
```

`n` is 24 random bytes, base64.

### `auth` (phone to desktop, sealed)

Keys: `op`. The phone's first frame, sealed with `s: 0` under the key from `hello.n` and this frame's own nonce. Opening it is the proof the phone holds the token; the token itself is never sent.

```json
{ "op": "auth" }
```

Ok: `{ "op": "ack", "of": "auth" }`, then `{ "op": "ticket", ... }` and `{ "op": "team", ... }` (below), all sealed. A first frame that does not open, or a clear frame other than the old `auth`: clear `{ "op": "reject", "reason": "auth" }` and close `4001 auth`.

**Old phone apps.** A 0.2.0 or older app ignores `hello` and sends `{ "op": "auth", "token": "…" }` in the clear. The desktop closes it with `4003 upgrade` and sends nothing more; the app has to be updated. There is no plaintext fallback.

Anyone on the network may have read that token, so when it is the current token the desktop replaces it at once with a new random one, as Unpair does, and pushes the new pairing card to the window (`phone:card`). Unlike Unpair, it does not drop a linked phone. The token that crossed the network then fails a sealed `auth`. A clear token that is not the current one changes nothing, so nobody can force a new token without knowing the current one. After updating the app, scan the new code in Settings > Phone.

**Token.** `CONN_MOBILE_TOKEN` sets the token Conn starts with. Unpair, or a clear `auth` with the current token, replaces it for the rest of the run.

**New phone, old desktop.** A desktop from before version 2 sends no `hello`. The phone waits 5 seconds for one, closes, and says Conn on the computer needs an update.

### Dropping and coming back

The app closes the link when it leaves the screen, once nothing it sent is waiting for an answer, and opens it again when it returns. The desktop does not keep what a phone missed: after each reconnect the app asks for `projects` and for the open chat's `transcript`, and for another chat's when it is next opened.

## Pushes (desktop to phone)

### `ticket`

The pairing ticket for the folder the desktop has in front. Sent after auth and when the focused folder changes.

```json
{ "op": "ticket", "ticket": "conn://gate?url=ws%3A%2F%2F192.168.1.10%3A4777&token=…&project=%2Fhome%2Fme%2Fshop" }
```

### `team` (new)

The whole team view. Sent right after auth and again whenever it changes, debounced to at most one every 500 ms, and only when it reads differently from the last one sent on this connection (ignoring `at`). Replace the old view with it whole.

```json
{ "op": "team", "team": { "v": 1, "at": 1797234854333, "teammates": [], "needs": [], "working": [], "done": [], "routines": [], "projects": [] } }
```

`team` fields:

| Field | Type | |
| --- | --- | --- |
| `v` | `1` | Shape version. |
| `at` | number | When it was made. |
| `teammates` | Teammate[] | In the desktop's order. |
| `needs` | Need[] | Oldest first. |
| `working` | Working[] | Turns running now. |
| `done` | Done[] | Turns that ended since the desktop started, newest first, at most 10. |
| `routines` | Routine[] | |
| `projects` | Project[] | Folders open in the desktop. |

**Teammate**

| Field | Type | |
| --- | --- | --- |
| `id` | string | `tm_…` |
| `name`, `role` | string | `role` may be `""`. |
| `color` | string | Hex, `#4f8cff`. |
| `mark` | string | Its bot's body: one of the twelve marks in `src/shared/teammate.js` (`MARKS`). |
| `provider` | string | `claude`, `codex`, `opencode`, … |
| `model` | string | `""` means the agent's own default. |
| `mode` | string | `plan`, `ask`, `auto` or `bypass`. |
| `project` | string | The folder its chats run in. |
| `state` | `idle` \| `working` \| `needs` \| `failed` | |
| `line` | string | Its status line: `Asks: <title>`, `Wants to run npm test`, the step it is on, `<routine> failed · <why>`, its last reply, `Next: <routine> Tue 9:00`, or `No conversations yet`. |
| `at` | number | When the line happened; `0` when it has no time. |
| `needs` | number | Its open needs (not counting failed runs). |
| `chat`, `session` | string \| null | The conversation the line is about, else its latest; null when it has none. |

**Need**

| Field | Type | |
| --- | --- | --- |
| `id` | string | `action:<card>`, `perm:<card>`, `run:<run>` or `failed:<run>`. |
| `kind` | `question` \| `permission` \| `routine` | |
| `teammate` | string \| null | null for a plain chat's permission. |
| `chat`, `session` | string \| null | The chat to open. |
| `project` | string \| null | |
| `title` | string | One line: the card's question, `Wants to run npm test`, `Fuel report failed`, `Daily digest is waiting for you`. |
| `text` | string | More words: the card's text, a permission's reason, a failed run's error. |
| `command` | string | A Bash permission's command, else `""`. |
| `tool` | string | `ask_person`, the permission's tool name, or `""`. |
| `options` | `{label, detail}[]` | A question's answers; `[]` otherwise. |
| `multi` | boolean | More than one option may be picked. |
| `other` | boolean | Free text is allowed. |
| `at` | number | |
| `answer` | `{ id }` | Only on an `ask_person` card: answer with `answer`. |
| `decide` | `{ chat, id }` | Only on a permission (and an AskUserQuestion question): answer with `decide`. |
| `questions` | object[] | Only on an AskUserQuestion question: the tool's `questions` input, as the 0.1.3 app reads it. |
| `state` | `waiting` \| `failed` | Only on `kind: routine`. `waiting`: a run is paused on the person in `chat`. `failed`: the routine's latest run failed in the last 24 h; offer Run again (`run` with `routine`) and Dismiss (`dismiss` with `id`). |
| `routine`, `run` | string | Only on `kind: routine`. |

**Working**: `{ chat, session, teammate (string|null), project, provider, title, step, at }`. `step` is the current step as one line (`Thinking`, `Writing`, `Reading cart.js`, `Running npm test`, `Editing notes.md`, `Using the browser`); `at` when the turn started (0 when unknown).

**Done**: `{ chat, session, teammate (string|null), project, title, line, failed (boolean), at }`. `line` is the first line of the reply, or the error.

**Routine**

| Field | Type | |
| --- | --- | --- |
| `id`, `name`, `teammate` | string | |
| `on` | boolean | |
| `next` | number \| null | Next run, null when off. |
| `nextWords` | string | `In 22 min`, `Tue 9:00`, `""` when off. |
| `schedule` | string | `Weekdays at 10:00`. |
| `last` | `{ id, state, at, line }` \| null | `state`: `done`, `failed`, `missed`, `stopped`, `running`, `waiting`, `queued`. `line`: its reply's start, or why it failed. |
| `going` | boolean | A run is under way. |

**Project**: `{ dir, name, branch (string|null), working (number), waiting (number) }`. Branch is read from `.git/HEAD` (cheap). Line counts are on `facts`.

### `live`

Every agent event of every chat, as the desktop window hears it.

```json
{ "op": "live", "channel": "agent:message", "payload": { "chat": "h:claude:93fb7eea-…", "msg": { "type": "assistant", "message": { "content": [] } }, "teammate": "tm_ad9f1951a505" } }
```

A reply's streamed words (`content_block_delta` with a `text_delta` or `thinking_delta`) are joined for up to 80 ms per frame, so a delta holds a few words, not the agent's own pieces. Anything else is sent at once, after the words that came before it. A tool's input as it is typed (`input_json_delta`) is not sent: the whole call follows.

`channel` is one of `agent:message`, `agent:permission`, `agent:echo`, `agent:ready`, `agent:decided`, `agent:error`, `agent:closed`. `payload.chat` is the chat's phone name. New: `payload.teammate` is set when the chat is a teammate's (also on a teammate's first turn, before the desktop has filed it). New: a permission answered from the phone also comes back as `agent:decided`, and one answered from the phone or a desktop overlay carries the question's `answers` when it had any.

## Ops (phone to desktop)

### `ping`

Keys: `op`. Asks for a word back, to tell a quiet link from a dead one. The app sends it after 15 quiet seconds, after each message or decision, and drops the socket when nothing at all comes back in 8 seconds. A desktop from before it answers `unknown op`, which counts.

```json
{ "op": "ping" }
```

```json
{ "op": "ack", "of": "ping" }
```

The desktop does the same with WebSocket pings, every 30 seconds.

### `projects`

Keys: `op`, `nonce`.

```json
{ "op": "projects", "nonce": "p1" }
```

```json
{ "op": "ack", "of": "projects", "nonce": "p1", "ok": true, "folders": [ { "dir": "/home/me/shop", "name": "shop", "chats": [ { "id": "93fb7eea-…", "title": "Fix the coupon", "at": 1797234992633, "provider": "claude", "teammate": "tm_ad9f1951a505", "state": "idle", "pinAt": 0 } ], "done": [] } ] }
```

New: a chat row carries `teammate` when it is a teammate's chat; a plain chat has no `teammate` key. `state`: `idle`, `working`, `waiting`. Error: `{ "op": "ack", "of": "projects", "nonce": "p1", "error": "…" }`.

### `chats`

Keys: `op`, `project`, `nonce`. One folder's chats, rows as above without `state`/`pinAt`.

```json
{ "op": "chats", "project": "/home/me/shop", "nonce": "c1" }
```

```json
{ "op": "ack", "of": "chats", "project": "/home/me/shop", "nonce": "c1", "ok": true, "folder": "shop", "chats": [ { "id": "57826886-…", "title": "Plan the live map", "at": 1797235029939, "provider": "claude", "teammate": "tm_ad9f1951a505" } ] }
```

Error: `"That folder is not open in Conn."`, `"bad chats"`.

### `transcript`

Keys: `op`, `project`, `id` (session), `provider` (optional), `nonce`. The last 60 messages, stored-message shape.

```json
{ "op": "transcript", "project": "/home/me/shop", "id": "57826886-…", "provider": "claude", "nonce": "t1" }
```

```json
{ "op": "ack", "of": "transcript", "id": "57826886-…", "nonce": "t1", "ok": true, "messages": [ { "type": "user", "message": { "role": "user", "content": [ { "type": "text", "text": "Plan the live map" } ] } } ] }
```

Error: `"That folder is not open in Conn."`, `"No transcript for that chat."`. For a teammate's chat, `project` is the conversation's `project` from `conversations`.

### `send`

Keys: `op`, `chat`, `text`, `project`, `session`, `nonce`, `provider`, `images`, and new: `teammate`, `mode`, `model`.

| Key | Type | |
| --- | --- | --- |
| `chat` | string | Required. A new chat: a fresh key of the phone's own. An existing one: its phone name. |
| `text` | string | Required, not blank. |
| `project` | string | Required unless `teammate` is set; must be open in Conn. Ignored with `teammate`: a teammate's chat runs in its own folder, which Conn opens in the background if needed. |
| `session` | string \| null | The session to resume; not equal to `chat`. |
| `provider` | string | Default `claude`; with `teammate`, the teammate's own. |
| `images` | `{media, data}[]` | 1 to 4, base64. |
| `teammate` | string | New. Start (or carry on) a conversation with this teammate. |
| `mode` | `plan` \| `ask` \| `auto` | New. Only when the send starts a new chat. `bypass` is refused from the phone. With `teammate`, defaults to the teammate's mode. |
| `model` | string | New. Only when the send starts a new chat; `""` is the agent's own default. With `teammate`, defaults to the teammate's model. Values from `models`. |

New conversation with a teammate:

```json
{ "op": "send", "chat": "phone-k1", "teammate": "tm_ad9f1951a505", "text": "Plan the live map", "nonce": "n1" }
```

Plain chat in a project, on Sonnet in plan mode:

```json
{ "op": "send", "chat": "phone-p1", "project": "/home/me/shop", "text": "Why is the build 4 MB?", "model": "sonnet", "mode": "plan", "nonce": "n2" }
```

```json
{ "op": "ack", "of": "send", "chat": "phone-k1", "nonce": "n1", "ok": true, "sessionId": null, "teammate": "tm_ad9f1951a505", "project": "/home/me/shop" }
```

`sessionId` may be null until the agent starts; it then arrives on `live` `agent:ready`. New: `teammate` (when sent to one) and `project` (the folder it runs in). The chat is filed under the teammate on the desktop once its first session starts. Error: `{ "op": "ack", "of": "send", "chat": "phone-k1", "nonce": "n1", "error": "That teammate is no longer on your team." }`; also `"That folder is not open in Conn."`, `"bad send"`, `"blank text"`, `"chat matches session"`.

### `decide`

Keys: `op`, `chat`, `id`, `decision` (`allow` \| `deny` \| `always`), `input` (object, only with `allow`; AskUserQuestion's answers). Use a permission need's `decide.chat` and `decide.id`.

```json
{ "op": "decide", "chat": "h:claude:93fb7eea-…", "id": "p17972349771937jyb", "decision": "allow" }
```

```json
{ "op": "ack", "of": "decide", "chat": "h:claude:93fb7eea-…", "id": "p17972349771937jyb", "ok": true }
```

`already: true` with `ok: true` when the card was no longer open (answered on the desktop, or gone). Error: `{ "op": "ack", "of": "decide", "error": "bad decide" }`.

### `snapshot` (new)

Keys: `op`, `nonce`. The team view now, without waiting for a push.

```json
{ "op": "snapshot", "nonce": "s1" }
```

```json
{ "op": "ack", "of": "snapshot", "nonce": "s1", "ok": true, "team": { "v": 1, "at": 1797234854333, "teammates": [], "needs": [], "working": [], "done": [], "routines": [], "projects": [] } }
```

### `answer` (new)

Keys: `op`, `id`, `labels`, `other`, `dismissed`, `nonce`. Answers an `ask_person` card (`need.answer.id`). `labels`: up to 20 option labels (one for a single-choice card; extra ones are dropped). `other`: free text, only kept when the card allows it, up to 4000 characters. `dismissed: true` puts the card away unanswered. The teammate gets the answer as a message in the card's chat.

```json
{ "op": "answer", "id": "act_e83fc7", "labels": ["Live map"], "nonce": "a1" }
```

```json
{ "op": "ack", "of": "answer", "nonce": "a1", "id": "act_e83fc7", "ok": true, "delivered": true }
```

`delivered: false` with `warning: string` means the answer is saved but the desktop window has not taken it into the chat yet. Errors:

```json
{ "op": "ack", "of": "answer", "nonce": "a2", "id": "act_e83fc7", "error": "That card was already answered.", "already": true, "state": "answered", "by": "home" }
```

`already: true` means someone answered it first (desktop chat, Home, or an earlier phone answer); `state` is `answered`, `dismissed` or `expired`, `by` is `chat`, `home`, `phone` or `desktop` (the Conn bar). Show it as settled, not as a failure. Others: `"That card is gone."` with `gone: true`, `"Pick an option."`, `"Another window is saving an answer. Try again."`, `"bad answer"`.

### `run` (new)

Keys: `op`, `routine`, `nonce`. Runs a routine now.

```json
{ "op": "run", "routine": "rt_b6bc086d6503", "nonce": "r1" }
```

```json
{ "op": "ack", "of": "run", "nonce": "r1", "routine": "rt_b6bc086d6503", "ok": true, "run": "rr_8d9e84c15f" }
```

Errors: `"That routine is no longer there."`, `"Its teammate is no longer on the team."`, `"A run of Daily digest is still going. Wait for it to end, or stop it in its chat."`, `"bad run"`.

### `dismiss` (new)

Keys: `op`, `id`, `nonce`. Puts a `failed:` need away (the teammate stops reading as failed for it). Held until the desktop restarts.

```json
{ "op": "dismiss", "id": "failed:rr_7b0efb01ec", "nonce": "d1" }
```

```json
{ "op": "ack", "of": "dismiss", "nonce": "d1", "id": "failed:rr_7b0efb01ec", "ok": true }
```

Error: `"Only a failed routine run can be dismissed here."`.

### `conversations` (new)

Keys: `op`, `teammate`, `nonce`. A teammate's conversations, newest first. Opens the teammate's folder in the background if the desktop has not got it, so `transcript` works.

```json
{ "op": "conversations", "teammate": "tm_ad9f1951a505", "nonce": "c1" }
```

```json
{ "op": "ack", "of": "conversations", "nonce": "c1", "teammate": "tm_ad9f1951a505", "ok": true, "chats": [ { "id": "57826886-…", "chat": "phone-k1", "provider": "claude", "title": "Plan the live map", "at": 1797235029943, "reply": "Hello from Builder.", "project": "/home/me/shop", "state": "idle" } ] }
```

`id` is the session (null for a chat still starting), `chat` its phone name, `state` `idle` \| `working` \| `waiting`. Open it with `transcript { project, id, provider }`, write to it with `send { chat, session: id, teammate }`. Error: `"That teammate is no longer on your team."`.

### `facts` (new)

Keys: `op`, `project`, `nonce`. A folder's branch and what is not committed. Runs `git status` and `git diff --numstat`, so ask when a project screen opens, not on a timer.

```json
{ "op": "facts", "project": "/home/me/shop", "nonce": "f1" }
```

```json
{ "op": "ack", "of": "facts", "nonce": "f1", "project": "/home/me/shop", "ok": true, "branch": "main", "repo": true, "files": 2, "added": 18, "removed": 2 }
```

`repo: false` (and zeros) for a folder that is not a git repository. Error: `"That folder is not open in Conn."`.

### `models` (new)

Keys: `op`, `nonce`. What a new chat can be started on.

```json
{ "op": "models", "nonce": "m1" }
```

```json
{ "op": "ack", "of": "models", "nonce": "m1", "ok": true, "models": [ { "value": "default", "name": "Default (Opus 5.5)", "provider": "claude" }, { "value": "sonnet", "name": "Sonnet 5.5", "provider": "claude" } ], "modes": ["plan", "ask", "auto"] }
```

Filter `models` by the chat's `provider`. A chat's current model and mode arrive on `live` `agent:ready` (`model`, `mode`, and for Claude `modelChoice`).
