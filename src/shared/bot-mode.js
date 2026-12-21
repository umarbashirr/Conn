'use strict';
/* Bot mode (docs/plans/teammates/specs/17-bot-mode.md): a teammate that uses
   only Conn's tools, apps and skills, never what the agent CLI has installed
   for the person. The CLI is only the model.

   One row per provider, one column per part of the CLI's own setup. `off`
   means Conn switches it off when the session starts; `kept` means the CLI
   has no switch for it, and the editor says so under the toggle. The start
   options below are the only place a cell turns into flags, so a row and
   what it starts with cannot drift apart without the check failing. */

const PARTS = ['mcp', 'skills', 'plugins', 'commands'];

const PART_NAMES = {
  mcp: 'MCP servers',
  skills: 'skills',
  plugins: 'plugins',
  commands: 'slash commands',
};

const TABLE = {
  claude: { mcp: 'off', skills: 'off', plugins: 'off', commands: 'off' },
  // Custom prompts are a codex TUI feature; the app server Conn drives never
  // expands them, so there is nothing to switch off.
  codex: { mcp: 'off', skills: 'off', plugins: 'off', commands: 'off' },
  // OPENCODE_CONFIG_CONTENT merges into the person's config, and its plugin
  // and command lists add to theirs rather than replace them.
  opencode: { mcp: 'off', skills: 'off', plugins: 'kept', commands: 'kept' },
  // --dynamic-retrieval skills=off is Copilot's only skills switch, and it
  // writes the choice to the person's config.
  copilot: { mcp: 'off', skills: 'kept', plugins: 'kept', commands: 'kept' },
  // Only what Grok borrows from Claude, Codex and Cursor has a switch.
  grok: { mcp: 'kept', skills: 'kept', plugins: 'kept', commands: 'kept' },
  cursor: { mcp: 'kept', skills: 'kept', plugins: 'kept', commands: 'kept' },
};

// The parts a provider keeps on in bot mode, in the editor's words.
function kept(provider) {
  const row = TABLE[provider];
  if (!row) return [];
  return PARTS.filter((p) => row[p] === 'kept').map((p) => PART_NAMES[p]);
}

/* Claude, as options for the Agent SDK's query(). No setting sources means
   no installed plugins, user or project skills, commands or hooks; strict MCP
   means only the servers Conn passes. Claude's built-in plugins load whatever
   the settings say, so `skills` lists only Conn's (conn-skills:<name>, from
   the plugin Conn passes itself), which hides theirs from the model. */
function claudeOptions(connSkills = []) {
  return {
    settingSources: [],
    strictMcpConfig: true,
    skills: [...connSkills],
    settings: { disableClaudeAiConnectors: true },
    env: { CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1' },
  };
}

/* Codex, as `-c` overrides for this process alone, never written to the
   person's config.toml. `servers` are the names in their config.toml. */
function codexConfig(servers = []) {
  return [
    ...servers.map((name) => `mcp_servers.${tomlKey(name)}.enabled=false`),
    'features.apps=false',
    'features.plugins=false',
    'skills.include_instructions=false',
    'skills.bundled.enabled=false',
  ];
}

const tomlKey = (name) => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name));

// Grok's switches for what it borrows from the other CLIs.
const GROK_BORROWED = ['CLAUDE', 'CODEX', 'CURSOR'].flatMap((cli) => ['MCPS', 'SKILLS', 'RULES', 'HOOKS', 'AGENTS'].map((part) => `GROK_${cli}_${part}_ENABLED`));

/* An ACP agent's launch ({ argv, env, meta }, see acp-session.js) with bot
   mode applied. `own` is what the person configured for that CLI: the MCP
   server names, and for OpenCode whether they sit under `mcp.servers` (2.x)
   rather than under `mcp` (1.x). A provider with no switch gets its launch
   back unchanged. */
function acpLaunch(provider, launch = {}, own = {}) {
  const servers = own.servers || [];
  const argv = launch.argv || [];
  const env = launch.env || {};
  if (provider === 'opencode') {
    let config = {};
    try { config = JSON.parse(env.OPENCODE_CONFIG_CONTENT || '{}') || {}; } catch {}
    const off = (table = {}) => ({ ...table, ...Object.fromEntries(servers.map((name) => [name, { ...(table[name] || {}), enabled: false }])) });
    const mcp = own.nested ? { ...config.mcp, servers: off(config.mcp?.servers) } : off(config.mcp);
    const next = { ...config, mcp, permission: { ...(config.permission || {}), skill: 'deny' } };
    return { ...launch, env: { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(next), OPENCODE_DISABLE_PROJECT_CONFIG: '1' } };
  }
  if (provider === 'copilot') {
    return { ...launch, argv: [...argv, '--disable-builtin-mcps', ...servers.flatMap((name) => ['--disable-mcp-server', name])] };
  }
  if (provider === 'grok') {
    return { ...launch, env: { ...env, ...Object.fromEntries(GROK_BORROWED.map((k) => [k, 'false'])) } };
  }
  return launch;
}

/* What the editor says under the switch while it is on: what the teammate
   uses, and anything the CLI keeps because it has no switch for it. */
function onLine(provider, label) {
  const left = kept(provider);
  if (!left.length) return `Only Conn's tools, apps and skills, none of ${label}'s own.`;
  if (left.length === PARTS.length) return `Only Conn's tools, apps and skills, but ${label} has no switch for its own MCP servers, skills, plugins or commands, so they stay on.`;
  const list = left.length > 1 ? `${left.slice(0, -1).join(', ')} and ${left.at(-1)}` : left[0];
  return `Only Conn's tools, apps and skills. ${label} has no switch for its own ${list}, so they stay on.`;
}

module.exports = { onLine, PARTS, PART_NAMES, TABLE, kept, claudeOptions, codexConfig, acpLaunch, GROK_BORROWED };
