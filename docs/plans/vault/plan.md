# Vault

The goal is a vault like Grok Bot's. Agents use your secrets, logins, contact details and cards without the model ever seeing a password, key or card number. Values are write-only once saved. Each item says which teammates may use it.

## What exists

`src/main/vault.js` keeps one folder per item, each holding `credential.json` `{name, sealed, app?}`. `sealed` is the value encrypted by Electron safeStorage (on Linux, only when a real keyring backend is present). Settings › Vault adds, replaces and deletes plain credentials, and never shows a value. The GitHub, Gmail and OpenRouter apps keep their tokens here, marked with `app`. No agent can use a plain credential.

## Data model

`credential.json` gains three fields. An item without `kind` is a plain credential, and the app items keep working unchanged.

| Field | Meaning |
| --- | --- |
| `kind` | `secret`, `login`, `contact` or `card`. |
| `meta` | The fields Settings shows: a secret's variable name, a login's site and username, a card's brand, last four digits and expiry. An agent is told a login's site and a secret's variable name, and nothing else. |
| `access` | `all`, meaning you and every teammate, or a list of teammate ids. A chat without a teammate counts as you, so it gets only `all` items. |

An item with a `kind` is sealed whole: `details` holds its name and `meta`, encrypted, and the file itself says only `Locked item`, the kind and the access list. Items saved before that are sealed when the vault opens, each read back before its file is replaced. A plain credential and an app item keep a readable name.

`sealed` holds the secret value. For a kind with several secret fields (a card's number, expiry and CVC), it holds them as one JSON string.

## Rules every phase keeps

- A saved value never goes to the renderer. `vault:list` returns names and `meta` only.
- No value goes into a tool's arguments or its result. A permission card shows its arguments, and the model reads its result.
- `send()` (window, phone and phone team) and the turn's disk writers (run trace, teammate mirror, delegations) pass through a redactor. It replaces every vault value that is 8 characters or longer with `[vault: <name>]`. This is a backstop only. The real guard is that values never reach the model.
- Agents are told the rule: never print, echo, log or write a vault value; refer to a secret by its variable name.

## Phases

All seven are built.

1. **Environment secrets.** An item of kind `secret` names a variable (`STRIPE_KEY`). Each session started for a chat gets the variables it may use in its environment: Claude through the SDK `env`, Codex through its app-server process, the ACP agents through their spawn env. Terminals get the `all` items. Claude and Codex are told the names and the rule in their instructions. The redactor ships here, because `echo $STRIPE_KEY` is the first thing that could leak a value.
2. **MCP tokens.** A header value a server is added with (a pasted token) goes into the vault as an item of app `mcp`; `mcp.json` keeps `vaultHeaders` (the item id) and `headerKeys`. One already in `mcp.json` moves when the vault opens. `mcp-proxy.js` runs where the vault cannot be opened, so it asks main for the headers over the bridge (`GET /mcp-headers/<name>`), with the bridge token and a key made for that server for this run of Conn. Neither the token nor the header is ever on a command line.
3. **Logins and browser fill.** An item of kind `login` holds a site (an origin), a username and a sealed password. `vault_list` names what the chat may use; `vault_fill {item, fields: {field: ref}, submit?}` fills the browser pane from main. On the saved site or a subdomain of it, it fills without asking. Anywhere else, plain http for an https login included, it asks first with the lookalike warning. Always on that card remembers the item on that site for the chat only. Leak fixes:
   - snapshot and find print password and card inputs (`type=password`, or a password, one-time-code or `cc-*` autocomplete) as `value="••••"`, and find no longer matches on their value;
   - `fill` no longer returns such a field's value;
   - every browser tool's result passes through the redactor before the model gets it.
4. **Contact info and cards.** Contact items fill name, email, phone and address fields. Card items fill number, name, expiry, month, year and CVC; the agent is told only that it is a card. Every card use asks, until Always for that site in that chat. Fields left empty in an edit keep their saved value.
5. **Import.** Settings › Vault › Import reads a passwords CSV from Chrome, 1Password, Bitwarden or Safari in main, after asking who the logins are for. A login already saved for the same site and username is skipped.
6. **1Password.** Through `op`, by the 1Password app's CLI integration or a service account token kept in the vault (passed to `op` in its environment). Its logins join `vault_list` for the chats it is shared with; every use asks, and the password read for it is added to the redactor.
7. **Asking in the chat.** `vault_request {kind, reason?, item?, field?, submit?}` asks for a login, card, contact details or a one-time code. The site is the page's, or the frame's the field is in, never the agent's word. Something this chat may already use is named without asking anyone. Otherwise a card in the chat takes it (`vault-ask-card.jsx`): what is typed goes over `vault:provide` to main (`vault-ask.js`) and into the vault, for that teammate alone unless the person ticks every teammate. The card first offers matching items the teammate may not use yet; the agent never hears of those. The agent gets the item's id and a name made from the site. A code is typed into the page and never saved. What goes to the phone and the overlays says only the kind and the site, and they can only turn it down.

   What keeps a filled value from being read back (`secret-guard.js`, one per tab):
   - a filled field is drawn as dots and prints as `••••` in a snapshot;
   - while the document holds one, `evaluate`, `html`, `record`, copying and selectors on a value are refused, and a screenshot is refused if the value is showing;
   - every result from that tab has the values taken out, in the encodings a script would reach for first;
   - a password goes only into a password field, and a login only into a form of its own site unless the person allows another.

## Checks

- `scripts/vault-secrets-check.mjs`, `scripts/vault-mcp-check.mjs`, `scripts/vault-fill-check.mjs` and `scripts/vault-ask-check.mjs`.
- Proved in the app with the real Claude CLI: a secret read from the environment and masked when echoed; a login filled on a lookalike origin after the approval card, with the password only in the page's POST; a card filled after one approval and Always; a CSV import; the MCP proxy fetching its token from Conn.

## Gaps

- Codex and the ACP agents are wired the same way but were not run in the app (no accounts in the test home). Codex may drop variables named like `*KEY*` or `*TOKEN*` from its shell commands by its own default policy.
- The agents other than Claude and Codex get the variables and the tools but not the note naming them.
- An agent that echoes a secret anyway puts it in the CLI's own transcript, which Conn does not write. A value split across two terminal chunks is not masked.
- Once signed in, a site may show the account's email or address on its own pages. Long ones are masked in results from that tab; a picture of the page is not.
- An environment secret is in the shell's environment by design, so an agent that runs `env` can read it. Logins, cards, contact details and codes never are.
- On Linux any program running as the person can ask the unlocked keyring, and that includes an agent's shell.
- A real 1Password account was not tried; `op` was stood in for.

## Not doing

- Showing a saved value, ever.
- On-device card scanning.
