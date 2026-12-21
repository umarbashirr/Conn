# Vault

The goal is a vault like Grok Bot's. Agents use your secrets, logins, contact details and cards without the model ever seeing a password, key or card number. Values are write-only once saved. Each item says which teammates may use it.

## What exists

`src/main/vault.js` keeps one folder per item, each holding `credential.json` `{name, sealed, app?}`. `sealed` is the value encrypted by Electron safeStorage (on Linux, only when a real keyring backend is present). Settings › Vault adds, replaces and deletes plain credentials, and never shows a value. The GitHub, Gmail and OpenRouter apps keep their tokens here, marked with `app`. No agent can use a plain credential.

## Data model

`credential.json` gains three fields. An item without `kind` is a plain credential, and the app items keep working unchanged.

| Field | Meaning |
| --- | --- |
| `kind` | `secret`, `login`, `contact` or `card`. |
| `meta` | The fields that are not secret and that the agent may read: a secret's variable name, a login's site and username, a card's brand and last four digits. |
| `access` | `all`, meaning you and every teammate, or a list of teammate ids. A chat without a teammate counts as you, so it gets only `all` items. |

`sealed` holds the secret value. For a kind with several secret fields (a card's number, expiry and CVC), it holds them as one JSON string.

## Rules every phase keeps

- A value never goes to the renderer. `vault:list` returns names and `meta` only.
- No value goes into a tool's arguments or its result. A permission card shows its arguments, and the model reads its result.
- `send()` (window, phone and phone team) and the turn's disk writers (run trace, teammate mirror, delegations) pass through a redactor. It replaces every vault value that is 8 characters or longer with `[vault: <name>]`. This is a backstop only. The real guard is that values never reach the model.
- Agents are told the rule: never print, echo, log or write a vault value; refer to a secret by its variable name.

## Phases

1. **Environment secrets.** An item of kind `secret` names a variable (`STRIPE_KEY`). Each session started for a chat gets the variables it may use in its environment: Claude through the SDK `env`, Codex through its app-server process, the ACP agents through their spawn env. Terminals get the `all` items. Claude and Codex are told the names and the rule in their instructions. The redactor ships here, because `echo $STRIPE_KEY` is the first thing that could leak a value. The Settings › Vault page gets kinds, an access picker and the New item menu.
2. **MCP tokens.** A server added in the MCP registry with a pasted token stores it in the vault rather than in `~/.conn/mcp.json`. Main resolves it when the session starts and passes it in the launch env. Codex's `-c` overrides put env on its command line, so Codex gets the token another way, or not at all.
3. **Logins and browser fill.** An item of kind `login` holds a site, a username and a sealed password. A new tool, `vault_fill_login {item, username?, password}`, takes element refs only. Main reads the pane's URL. If the page's site differs from the saved one, it asks you first ("Only allow this if it's the same service as the saved site. A lookalike site could take your password."). Then it fills the fields and returns `{ok}`. Fixes needed for this phase:
   - `fill` stops returning `value`;
   - snapshot and find print password inputs as `value="••••"`;
   - `agent:activity` drops the arguments of vault tools.
4. **Contact info and cards.** Contact items (name, email, phone, address) can be filled into forms the same way. Card items fill the number, expiry, CVC and billing address through the same tool path. Every card use asks you first, every time. The agent sees only the brand and last four digits.
5. **Import.** CSV import of logins from Chrome, Bitwarden, 1Password and Safari, read in main. The file never goes to the renderer.
6. **1Password.** Read items through `op` with a service account or the desktop app integration, with an approval per request.

## Not doing

- Showing a saved value, ever. Replacing a value is the only edit.
- On-device card scanning.
