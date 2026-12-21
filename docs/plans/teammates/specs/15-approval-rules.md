# Approval rules for app actions

A person decides, per teammate, app and action, whether Conn asks before a teammate's call to a
Marketplace app (GitHub, Gmail) goes through. Conn enforces the rule in its main process, so a
call the person denies never reaches the app and never touches the network.

## Data shape

```
Rule     = { teammate, app, action, decision: 'ask' | 'allow' }
File     = app-approvals.json in the user data dir: { version: 1, rules: { [key]: Rule } }
key      = `${teammate}:${app}:${action}`
Action   = an entry in the app's tool table: { label, writes }
```

Each app's actions live next to its tool definition, in `src/shared/github-tool.js` and
`src/shared/gmail-tool.js`, as `ACTIONS` plus `actionOf(args)`, which maps a call's arguments to
one action. Today both tools only read:

| App | Action | Label | Writes | Default |
| --- | --- | --- | --- | --- |
| github | `issues` | Read issues | no | allow |
| github | `pulls` | Read pull requests | no | allow |
| gmail | `messages` | Read messages | no | allow |
| gmail | `threads` | Read threads | no | allow |

A rule's absence means the default: an action that reads is allowed, an action that writes asks.
A future write action (comment on an issue, draft a reply) only adds a row with `writes: true` and
is gated from its first call.

`src/shared/app-approval.js` holds the pure part: parsing the file, the key, the default, the
decision for a call, and the refusal text. `src/main/app-approvals.js` holds the file and the gate.

## The file

Written the way `routines.js` writes: a temp file renamed over the old one, a lock while a change
is read, applied and written, and the change merged by key into what is on disk, because any Conn
window may write. A read never throws. A file that does not parse is renamed
`app-approvals.json.corrupt-<time>` and the defaults apply. Every call reads the file again, so a
rule changed in any window applies to the next call.

## The gate

There is one place app tools are called: `readAppForChat` in `src/main/index.js`. Claude's
in-process tools (`agent.js` `appReads`) reach it through the session's `invoke`, and codex and
the ACP agents reach it through Conn's MCP server and the bridge (`runBridgeTool`). The gate runs
there, after the access check and before `app.run`:

| Decision | What happens |
| --- | --- |
| `allow` | The call goes to the app. |
| `ask` | Conn shows a permission card in the chat and waits. |
| card: Allow | The call goes to the app once. |
| card: Always | Conn writes `{ decision: 'allow' }` for this teammate, app and action, then the call goes. |
| card: Deny, Stop, 5 minutes, the caller gives up | The agent gets the refusal text. The app is never called. |

The card is the bridge's permission card (`askBridge`), so it waits the same way, is answered from
the window or the phone, and is denied by Stop. Access is checked again after the card, so a grant
revoked while the card waited still refuses the call.

Refusal text: `The person denied this <App> action (<label>). Don't retry it; say in your reply
what you needed it for.`

## UI

Marketplace, Manage GitHub or Manage Gmail, under Teammate access: each granted teammate lists the
app's actions, each with a select of **Always ask** or **Allow without asking**. The card's
**Always** button writes the same rule, and the dialog shows it the next time it opens.

## Checks

- `scripts/app-approvals-check.mjs`, plain node: a stub app records calls. A denied action is never
  recorded, an allowed action is recorded once, Always writes a rule and the next call does not
  ask, a rule changed between calls applies to the next call, a corrupt file is set aside, two
  writers merge by key, and the defaults follow `writes`.
- Live, through `.claude/skills/verify/drive.mjs --xvfb --claude`: a teammate with GitHub (a stub
  grant, no real account) asks to list issues with the rule on `ask`; the card shows, Deny puts the
  refusal text in the chat, and the stub app records no call.

## Blast radius

No new network calls. A rule only ever stops or delays a call to an app the person already granted.
