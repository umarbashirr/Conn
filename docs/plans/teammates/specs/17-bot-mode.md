# Bot mode

A teammate with bot mode on works only with what Conn gives it: Conn's tools
(browser, computer, team, routines, memory, history, messenger), Conn's apps
(GitHub, Gmail), Conn's skills and the MCP servers added in Conn. What the
agent CLI has installed for the person (its MCP servers, skills, plugins and
slash commands) is off for that teammate's sessions. The CLI is only the
model, as the 2026-12-06 direction in `../plan.md` says.

## Data

The teammate gains `bot: boolean`. A file that does not say is off, like every
other switch. A new teammate starts with it off, so nothing changes for
anyone until they turn it on.

What each CLI can switch off is a table in `src/shared/bot-mode.js`, one row
per provider and one column per part (`mcp`, `skills`, `plugins`,
`commands`). A cell is `off` (Conn turns it off when the session starts) or
`kept` (the CLI has no switch for it, so it stays on). The editor reads the
`kept` cells and names them under the switch rather than pretend.

| Provider | MCP servers | Skills | Plugins | Slash commands |
| --- | --- | --- | --- | --- |
| Claude | off | off | off | off |
| Codex | off | off | off | off |
| OpenCode | off | off | kept | kept |
| Copilot | off | kept | kept | kept |
| Grok | kept | kept | kept | kept |
| Cursor | kept | kept | kept | kept |

## How each one is switched off

The table's start options come from pure functions in the same file, so the
check can assert them without a CLI.

- Claude: `settingSources: []` (no user or project settings, so no installed
  plugins, user skills, slash commands or hooks), `strictMcpConfig: true`
  (only the servers Conn passes), `disableClaudeAiConnectors`, and
  `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1` for the skills Claude ships.
  Claude's built-in plugins (`cc-plugin-*@builtin`) load whatever the
  settings say, so the SDK's `skills` option lists only the teammate's
  `conn-skills:<name>` skills, which hides every other skill from the model.
  The SDK also adds `Skill(conn-skills:<name>)` to the allowed tools, so a bot
  loads one of its Conn skills without a card; what the skill then does still
  asks. Full Claude setup then only decides the built-in tools.
- Codex: `-c` overrides for this process only, never a write to
  `config.toml`: `mcp_servers.<name>.enabled=false` for every server in the
  person's `config.toml`, `features.apps=false`, `features.plugins=false`,
  `skills.include_instructions=false` and `skills.bundled.enabled=false`.
  Custom prompts are a codex TUI feature that the app server Conn drives never
  expands. A Conn server with the same name as one of the person's is not
  started, as before.
- OpenCode: its `OPENCODE_CONFIG_CONTENT` gains `mcp.<name>.enabled=false` for
  every server in the person's global config and `permission.skill: deny`, and
  `OPENCODE_DISABLE_PROJECT_CONFIG=1` drops a folder's own config. Its
  `plugin` and `command` lists merge rather than replace, so they stay.
- Copilot: `--disable-builtin-mcps` and one `--disable-mcp-server <name>` per
  server in `~/.copilot/mcp-config.json`. Its only skills switch persists the
  choice to the person's config, so skills stay.
- Grok: the servers, skills, rules, hooks and agents it borrows from Claude,
  Codex and Cursor are switched off with its `GROK_*_ENABLED` variables. Its
  own config has no per-process switch, so its own parts stay.
- Cursor: no switch for any of them.

Conn's own MCP servers (`~/.conn/mcp.json`) are Conn's, so a bot keeps them.

## Proof

- `scripts/bot-mode-check.mjs` checks the table and the start options of
  every provider, bot on and off.
- Live, Claude: the driven app with `--claude`, a throwaway HOME holding a
  user MCP server and a user skill. A bot teammate's request lists neither; a
  teammate with bot mode off still lists both.
- Codex was checked against the real CLI and the fake Responses API: the
  overrides take the skills block out of the request and show the server as
  disabled in `codex mcp list`. The other CLIs are proven by start options only.

## Out of scope

Hiding a CLI's own parts in the MCP and skills panels while a bot chat is
open. Grok and Cursor switches, until those CLIs have one.
