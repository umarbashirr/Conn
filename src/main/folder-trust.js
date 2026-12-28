'use strict';
/* Which folders may run their own code.

   A project can bring programs with it: hooks and MCP servers for an agent,
   git hooks, filters in .git/config. Opening a folder is not a yes to those,
   so until the person trusts it a chat there runs on their own settings only.
   The list is real paths in ~/.conn/trusted-folders.json, and only this
   window's own page can add to it. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DIR } = require('./projects');
const safeGit = require('./safe-git');

const FILE = path.join(DIR, 'trusted-folders.json');

const real = (dir) => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function saved() {
  const list = readJson(FILE)?.folders;
  return Array.isArray(list) ? list.filter((d) => typeof d === 'string' && path.isAbsolute(d)) : [];
}

const holds = (parent, dir) => dir === parent || dir.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/* A trusted folder covers what is below it, which takes in the worktrees Conn
   makes in .claude/worktrees. The home folder, and any above it, covers only
   itself: a yes there would be a yes to every download. */
function isTrusted(dir) {
  if (typeof dir !== 'string' || !dir) return false;
  const at = real(dir);
  // Where chats with no project run. Conn's own, and nobody else's files.
  if (at === real(path.join(DIR, 'chats'))) return true;
  const home = real(os.homedir());
  return saved().some((d) => at === d || (holds(d, at) && !holds(d, home)));
}

function trust(dir) {
  const at = real(dir);
  if (!fs.statSync(at).isDirectory()) throw new Error(`${dir} is not a folder`);
  if (isTrusted(at)) return;
  save([...saved(), at]);
}

/* Takes one folder off the list. It is still trusted when another one on the
   list holds it. */
const untrust = (dir) => save(saved().filter((d) => d !== dir));

// For Settings: what is on the list, and whether it is still there.
const list = () => saved().map((dir) => ({ dir, missing: !fs.existsSync(dir) }));

/* The folder above, when a yes to it could be meant: people keep their projects
   side by side in one. Never the home folder or one above it, nor where
   downloads and temporary files land. */
function parentOf(dir) {
  const up = path.dirname(real(dir));
  const home = real(os.homedir());
  if (holds(up, home) || holds(up, real(os.tmpdir())) || holds(real(os.tmpdir()), up) || path.basename(up) === 'Downloads') return null;
  return up;
}

function save(folders) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ folders }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/* The folders Conn made for teammates before it kept this list, once: a file
   that is there has been through this. One that is a repository of its own may
   have been cloned there, so it is asked about like any other. */
function adopt(dirs) {
  if (fs.existsSync(FILE)) return;
  save([...new Set(dirs.filter((d) => fs.existsSync(d) && !fs.existsSync(path.join(d, '.git'))).map(real))]);
}

// ------------------------------------------------------- what a folder brings

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const listing = (dir) => { try { return fs.readdirSync(dir).filter((n) => !n.startsWith('.')); } catch { return []; } };
const keys = (v) => (v && typeof v === 'object' ? Object.keys(v) : []);

// The folder and each one above it up to the repository's root, as the CLIs
// look for skills and MCP servers. Outside a repository, only the folder.
function upToRoot(dir) {
  const dirs = [];
  for (let at = dir; ; at = path.dirname(at)) {
    dirs.push(at);
    if (fs.existsSync(path.join(at, '.git'))) return dirs;
    if (path.dirname(at) === at) return [dir];
  }
}

const HELPERS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'statusLine'];

// The project's settings files for Claude, less any that is the person's own,
// which is what ~/.claude/settings.json is to a chat in the home folder.
const claudeSettings = (dir) => (real(dir) === real(os.homedir()) ? ['settings.local.json'] : ['settings.json', 'settings.local.json'])
  .map((n) => readJson(path.join(dir, '.claude', n))).filter((s) => s && typeof s === 'object');

const commandsOf = (hooks) => Object.values(hooks || {}).flat().flatMap((e) => (Array.isArray(e?.hooks) ? e.hooks : [e])).filter(Boolean).length;
const claudeHooks = (dir) => claudeSettings(dir).reduce((n, s) => n + commandsOf(s.hooks), 0);
const servers = (names) => (names.length ? [`${names.length === 1 ? 'an MCP server' : 'MCP servers'} (${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''})`] : []);
const mcpNames = (dir, ...rel) => [...new Set(upToRoot(dir).flatMap((d) => keys(readJson(path.join(d, ...rel))?.mcpServers)))];

function forClaude(dir) {
  const own = real(os.homedir());
  const settings = claudeSettings(dir);
  const hooks = claudeHooks(dir);
  const allow = settings.reduce((n, s) => n + (Array.isArray(s.permissions?.allow) ? s.permissions.allow.length : 0), 0);
  const plugins = settings.flatMap((s) => Object.entries(s.enabledPlugins || {}).filter(([, on]) => on));
  const helpers = settings.some((s) => HELPERS.some((k) => s[k]));
  const env = settings.reduce((n, s) => n + keys(s.env).length, 0);
  const skills = upToRoot(dir).filter((d) => real(d) !== own)
    .reduce((n, d) => n + ['skills', 'commands', 'agents'].reduce((m, k) => m + listing(path.join(d, '.claude', k)).length, 0), 0);
  return [
    ...(hooks ? [many(hooks, 'hook')] : []),
    ...servers(mcpNames(dir, '.mcp.json')),
    ...(plugins.length ? [many(plugins.length, 'plugin')] : []),
    ...(helpers ? ['a helper command'] : []),
    ...(allow ? [many(allow, 'permission rule')] : []),
    ...(env ? [many(env, 'environment variable')] : []),
    ...(skills ? [many(skills, 'project skill')] : []),
  ];
}

const any = (dir, ...rels) => upToRoot(dir).some((d) => rels.some((r) => fs.existsSync(path.join(d, r))));
// Codex and OpenCode have one switch for all of a project's setup, and its
// AGENTS.md goes with the rest (codex 0.180.0, opencode 2.0.15).
const withAgentsMd = (dir, item) => [item, ...(any(dir, 'AGENTS.md') ? ['AGENTS.md instructions'] : [])];
// ~/.codex is the person's own, even when the home folder is a repository.
const codexSetup = (dir) => upToRoot(dir).some((d) => real(d) !== real(os.homedir()) && listing(path.join(d, '.codex')).length);

const BRINGS = {
  claude: forClaude,
  codex: (dir) => (codexSetup(dir) ? withAgentsMd(dir, 'Codex settings, hooks or MCP servers') : []),
  opencode: (dir) => (any(dir, 'opencode.json', 'opencode.jsonc', '.opencode') ? withAgentsMd(dir, 'OpenCode settings, plugins or MCP servers') : []),
  copilot: (dir) => [
    ...(copilotHooks(dir) ? ['Copilot hooks'] : []),
    ...servers([...new Set([...mcpNames(dir, '.mcp.json'), ...mcpNames(dir, '.github', 'mcp.json')])]),
  ],
  cursor: (dir) => (cursorHooks(dir) ? ['Cursor hooks'] : []),
  // Grok keeps its own list of trusted folders and loads nothing of the
  // project's in one that is not on it.
  grok: () => [],
};

const cursorHooks = (dir) => upToRoot(dir).some((d) => commandsOf(readJson(path.join(d, '.cursor', 'hooks.json'))?.hooks)) || claudeHooks(dir) > 0;
const githubHooks = (dir) => upToRoot(dir).some((d) => listing(path.join(d, '.github', 'hooks')).some((n) => n.endsWith('.json')));
const copilotHooks = (dir) => githubHooks(dir) || claudeHooks(dir) > 0
  || upToRoot(dir).some((d) => ['settings.json', 'settings.local.json'].some((n) => commandsOf(readJson(path.join(d, '.github', 'copilot', n))?.hooks)));

/* What an agent on `provider` would load from the folder itself, in words for
   the notice, or [] for nothing. */
const brings = (dir, provider) => BRINGS[provider]?.(dir) || [];

/* Whether this CLI runs the project's hooks whatever Conn starts it with.
   Tried with Copilot 1.0.129 over ACP, which ran .github/hooks in a folder its
   own help says it should skip, and not the hooks in its settings files.
   Cursor's help lists no switch. */
const NO_SWITCH = { cursor: ['Cursor', cursorHooks], copilot: ['Copilot', githubHooks] };
// Conn starts neither in a folder nobody has trusted that has some.
const runsAnyway = (dir, provider) => (NO_SWITCH[provider]?.[1](dir) ? NO_SWITCH[provider][0] : null);

// ------------------------------------------------------- the same, word for word

const LINES = 12;
// eslint-disable-next-line no-control-regex
const line = (s) => String(s).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 300);
const group = (label, lines) => {
  const all = [...new Set(lines.map(line).filter(Boolean))];
  return all.length ? [{ label, lines: all.slice(0, LINES), more: Math.max(0, all.length - LINES) }] : [];
};
const hookLines = (hooks) => Object.entries(hooks || {}).flatMap(([event, entries]) => [entries].flat()
  .flatMap((e) => (Array.isArray(e?.hooks) ? e.hooks : [e])).filter(Boolean)
  .map((h) => `${event}: ${h.command || h.bash || h.powershell || h.url || h.prompt || h.type || 'a hook'}`));
const serverLines = (dir, ...rel) => upToRoot(dir).flatMap((d) => Object.entries(readJson(path.join(d, ...rel))?.mcpServers || {}))
  .map(([name, s]) => `${name}: ${s?.url || [s?.command, ...(Array.isArray(s?.args) ? s.args : [])].filter(Boolean).join(' ')}`);
const jsonIn = (dir, ...rel) => listing(path.join(dir, ...rel)).filter((n) => n.endsWith('.json')).map((n) => readJson(path.join(dir, ...rel, n)));
const there = (dir, ...rels) => upToRoot(dir).flatMap((d) => rels.map((r) => path.join(d, r)).filter((f) => fs.existsSync(f)));
const claudeHookLines = (dir) => claudeSettings(dir).flatMap((s) => hookLines(s.hooks));

const EXACTLY = {
  claude: (dir) => {
    const settings = claudeSettings(dir);
    const own = real(os.homedir());
    return [
      ...group('Hooks', claudeHookLines(dir)),
      ...group('MCP servers', serverLines(dir, '.mcp.json')),
      ...group('Helper commands', settings.flatMap((s) => HELPERS.filter((k) => s[k]).map((k) => `${k}: ${s[k].command || s[k]}`))),
      ...group('Plugins', settings.flatMap((s) => Object.entries(s.enabledPlugins || {}).filter(([, on]) => on).map(([n]) => n))),
      ...group('Allowed without asking', settings.flatMap((s) => (Array.isArray(s.permissions?.allow) ? s.permissions.allow : []))),
      // Names only: a value may be a key.
      ...group('Environment variables', settings.flatMap((s) => keys(s.env))),
      ...group('Skills, commands and agents', upToRoot(dir).filter((d) => real(d) !== own)
        .flatMap((d) => ['skills', 'commands', 'agents'].flatMap((k) => listing(path.join(d, '.claude', k)).map((n) => path.join('.claude', k, n))))),
    ];
  },
  codex: (dir) => group('Files Codex reads', there(dir, '.codex', 'AGENTS.md')),
  opencode: (dir) => group('Files OpenCode reads', there(dir, 'opencode.json', 'opencode.jsonc', '.opencode', 'AGENTS.md')),
  copilot: (dir) => [
    ...group('Hooks', [
      ...upToRoot(dir).flatMap((d) => [...jsonIn(d, '.github', 'hooks'), ...['settings.json', 'settings.local.json'].map((n) => readJson(path.join(d, '.github', 'copilot', n)))]).flatMap((f) => hookLines(f?.hooks)),
      ...claudeHookLines(dir),
    ]),
    ...group('MCP servers', [...serverLines(dir, '.mcp.json'), ...serverLines(dir, '.github', 'mcp.json')]),
  ],
  cursor: (dir) => group('Hooks', [...upToRoot(dir).flatMap((d) => hookLines(readJson(path.join(d, '.cursor', 'hooks.json'))?.hooks)), ...claudeHookLines(dir)]),
};

async function gitExactly(dir) {
  const common = await safeGit.read(['rev-parse', '--git-common-dir'], { cwd: dir });
  if (common.code !== 0) return [];
  return group('Git', [
    ...listing(path.resolve(dir, common.stdout.trim(), 'hooks')).filter((n) => !n.endsWith('.sample')).map((n) => `hook: ${n}`),
    ...(await safeGit.programsIn(dir)).map((key) => `setting: ${key}`),
  ]);
}

async function gitBrings(dir) {
  const common = await safeGit.read(['rev-parse', '--git-common-dir'], { cwd: dir });
  if (common.code !== 0) return [];
  const hooks = listing(path.resolve(dir, common.stdout.trim(), 'hooks')).some((n) => !n.endsWith('.sample'));
  const programs = await safeGit.programsIn(dir);
  const remote = programs.some((key) => safeGit.LOCAL_REMOTE.test(key));
  return [
    ...(hooks || programs.some((key) => !safeGit.LOCAL_REMOTE.test(key)) ? ['git hooks or filters'] : []),
    ...(remote ? ['a git remote on this computer'] : []),
  ];
}

// What an agent CLI is started with, so that the git it runs by itself starts
// nothing a folder nobody trusts has named.
async function gitEnv(dir) {
  if (isTrusted(dir)) return {};
  return safeGit.envFor(dir, (await gitBrings(dir)).length > 0, require('./shell-env').env());
}

// For the notice in a chat: null when there is nothing to ask.
async function notice(dir, provider) {
  if (isTrusted(dir)) return null;
  const items = [...brings(dir, provider), ...await gitBrings(dir)];
  if (!items.length) return null;
  // What it is made of helps a person decide, and must never keep them from
  // being asked: a strange file in the folder can make reading it fail.
  let exactly = [];
  try { exactly = [...(EXACTLY[provider]?.(dir) || []), ...await gitExactly(dir)]; } catch { /* the names stand alone */ }
  return { dir, items, runsAnyway: runsAnyway(dir, provider), exactly, parent: parentOf(dir) };
}

module.exports = { FILE, upToRoot, isTrusted, trust, untrust, list, parentOf, adopt, brings, runsAnyway, gitEnv, notice };
