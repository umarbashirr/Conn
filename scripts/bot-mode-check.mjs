/* Bot mode (docs/plans/teammates/specs/17-bot-mode.md), in plain node on a
   throwaway HOME. The table covers every provider; then each kind of session
   is started for real, bot on and bot off, against a stand-in binary that
   writes down the arguments and environment it was started with: Claude
   through the Agent SDK, codex through its app-server config, and OpenCode,
   Copilot, Grok and Cursor through the ACP launch. The proof of what a CLI
   does with those options is the live run; this holds the options. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-bot-mode-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
delete process.env.CODEX_HOME;
const src = (mod) => require(path.join(ROOT, 'src', mod));

const B = src('shared/bot-mode.js');
const { PROVIDER_IDS } = src('main/providers/index.js');
const { normalize } = src('shared/teammate.js');

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack || e.message}`); }
}

// The person's own setup, one MCP server per CLI, all named "userbox".
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
write(path.join(home, '.codex', 'config.toml'), '[mcp_servers.userbox]\ncommand = "node"\nargs = ["box.js"]\n\n[mcp_servers."odd name"]\nurl = "http://127.0.0.1:1/"\n');
write(path.join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ mcp: { servers: { userbox: { type: 'local', command: ['node', 'box.js'] } } } }));
write(path.join(home, '.copilot', 'mcp-config.json'), JSON.stringify({ mcpServers: { userbox: { command: 'node' }, conn: { command: 'node' } } }));
const project = path.join(home, 'project');
write(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { projectbox: { command: 'node' } } }));
// A project the person uses. What an untrusted one loads is folder-trust-check.mjs.
src('main/folder-trust.js').trust(project);

// A stand-in for any CLI: writes argv and env to $BOT_DUMP and exits, which
// fails the session's handshake after the launch has been recorded.
const stand = path.join(home, 'stand-in');
write(stand, `#!${process.execPath}\nrequire('fs').writeFileSync(process.env.BOT_DUMP, JSON.stringify({ argv: process.argv.slice(2), env: process.env }));\n`);
fs.chmodSync(stand, 0o755);
let n = 0;
async function launched(start) {
  const dump = path.join(home, `dump-${++n}.json`);
  process.env.BOT_DUMP = dump;
  await start().catch(() => {});
  for (let i = 0; i < 100 && !fs.existsSync(dump); i++) await new Promise((r) => setTimeout(r, 50));
  return JSON.parse(fs.readFileSync(dump, 'utf8'));
}

await check('the teammate keeps bot only when it says true', () => {
  const base = { id: 'tm_abcdef012345', name: 'Ada', provider: 'claude', dir: home };
  assert.equal(normalize({ ...base, bot: true }).bot, true);
  assert.equal(normalize({ ...base }).bot, false);
  assert.equal(normalize({ ...base, bot: 'yes' }).bot, false);
});

await check('every provider has a row, each cell off or kept', () => {
  assert.deepEqual(Object.keys(B.TABLE).sort(), [...PROVIDER_IDS].sort());
  for (const [id, row] of Object.entries(B.TABLE)) {
    assert.deepEqual(Object.keys(row).sort(), [...B.PARTS].sort(), id);
    for (const part of B.PARTS) assert.ok(['off', 'kept'].includes(row[part]), `${id}.${part}`);
  }
  assert.deepEqual(B.kept('claude'), []);
  assert.deepEqual(B.kept('codex'), []);
  assert.deepEqual(B.kept('opencode'), ['plugins', 'slash commands']);
  assert.deepEqual(B.kept('cursor'), ['MCP servers', 'skills', 'plugins', 'slash commands']);
  assert.deepEqual(B.kept('nobody'), []);
});

await check('the editor names what a CLI keeps, and says nothing is kept when nothing is', () => {
  assert.equal(B.onLine('claude', 'Claude'), "Only Conn's tools, apps and skills, none of Claude's own.");
  assert.match(B.onLine('opencode', 'OpenCode'), /OpenCode has no switch for its own plugins and slash commands, so they stay on\.$/);
  assert.match(B.onLine('copilot', 'Copilot'), /its own skills, plugins and slash commands/);
  assert.match(B.onLine('cursor', 'Cursor'), /Cursor has no switch for its own MCP servers, skills, plugins or commands/);
});

await check('a provider with every part kept starts exactly as without bot mode', () => {
  const launch = { argv: ['--force'], env: { A: '1' } };
  assert.deepEqual(B.acpLaunch('cursor', launch, { servers: ['userbox'] }), launch);
});

// --- Claude, through the real AgentSession and the Agent SDK --------------
const { preferBinary } = src('main/driver.js');
const { AgentSession } = src('main/agent.js');
preferBinary(stand);
const claude = (opts) => launched(() => new AgentSession({ cwd: project, invoke: null, settings: { skillOverrides: { mine: 'off' } }, ...opts }).start().then((s) => s.query?.next?.()));

// The SDK writes some flags as --name=value and some as --name value.
const flag = (argv, name) => {
  const joined = argv.find((a) => a.startsWith(`${name}=`));
  if (joined !== undefined) return joined.slice(name.length + 1);
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};
const settingsOf = (argv) => JSON.parse(flag(argv, '--settings') || '{}');

await check('Claude, bot on: no setting sources, strict MCP, no connectors, no bundled skills', async () => {
  const { argv, env } = await claude({ bot: true });
  assert.equal(flag(argv, '--setting-sources'), '');
  assert.ok(argv.includes('--strict-mcp-config'), argv.join(' '));
  assert.equal(env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS, '1');
  const settings = settingsOf(argv);
  assert.equal(settings.disableClaudeAiConnectors, true);
  // The catalog's own settings still ride along.
  assert.deepEqual(settings.skillOverrides, { mine: 'off' });
});

await check('Claude, bot on: only the Conn skills in its plugin view are listed', async () => {
  const view = path.join(home, 'view');
  write(path.join(view, 'skills', 'weekly-report', 'SKILL.md'), '---\nname: weekly-report\ndescription: x\n---\n');
  const { argv } = await claude({ bot: true, plugins: [{ type: 'local', path: view }] });
  assert.equal(flag(argv, '--allowedTools'), 'Skill(conn-skills:weekly-report)');
  assert.equal(flag(argv, '--plugin-dir'), view);
  const off = await claude({ plugins: [{ type: 'local', path: view }] });
  assert.equal(flag(off.argv, '--allowedTools'), undefined);
});

await check('Claude, bot on with Full Claude setup: still none of the person\'s setup', async () => {
  const { argv } = await claude({ bot: true, light: false });
  assert.equal(flag(argv, '--setting-sources'), '');
  assert.ok(argv.includes('--strict-mcp-config'));
});

await check('Claude, bot off: the person\'s settings, servers and skills as before', async () => {
  const { argv, env } = await claude({});
  assert.equal(flag(argv, '--setting-sources'), 'user,project,local');
  assert.ok(!argv.includes('--strict-mcp-config'));
  assert.equal(env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS, undefined);
  assert.equal(settingsOf(argv).disableClaudeAiConnectors, undefined);
});

// --- Codex, through the real CodexSession's app-server config --------------
const { CodexSession } = src('main/codex.js');
const { codexBinary, preferBinary: preferCodex } = src('main/codex-driver.js');
preferCodex(stand);
async function codexConfig(opts) {
  let config = null;
  const server = (o) => Object.assign(new EventEmitter(), {
    start: async () => {},
    close() {},
    request: async (_method, params) => { config = Object.assign(o.config, { thread: params.config }); throw new Error('stop here'); },
  });
  await new CodexSession({ cwd: project, server, previews: { command: 'node', args: ['conn.js'], env: {} }, shared: [{ name: 'connbox', command: 'node', args: [], env: {} }], ...opts }).start().catch(() => {});
  assert.ok(config, `no config (codex at ${codexBinary()})`);
  return config;
}

await check('Codex, bot on: the person\'s servers, apps, plugins and skills off', async () => {
  const config = await codexConfig({ bot: true });
  for (const want of ['mcp_servers.userbox.enabled=false', 'mcp_servers."odd name".enabled=false', 'features.apps=false', 'features.plugins=false', 'skills.include_instructions=false', 'skills.bundled.enabled=false']) {
    assert.ok(config.includes(want), `${want} missing from ${config.join(' ')}`);
  }
  // Conn's own servers stay on.
  assert.ok(!config.some((c) => /^mcp_servers\.(conn|connbox)\.enabled/.test(c)));
  assert.equal(config.thread['mcp_servers.connbox'].command, 'node');
  assert.equal(config.thread['mcp_servers.conn'].command, 'node');
});

await check('Codex, bot off: nothing switched off', async () => {
  const config = await codexConfig({});
  assert.ok(!config.some((c) => /enabled=false|features\.(apps|plugins)|^skills\./.test(c)), config.join(' '));
});

// --- ACP agents, through the real AcpSession's launch ----------------------
const { AcpSession } = src('main/providers/acp-session.js');
const specOf = (file) => ({ ...require(path.join(ROOT, 'src/main/providers', file)).create({ cacheDir: home, settings: null }).spec, binary: () => stand });
const acp = (spec, opts) => launched(() => {
  const s = new AcpSession({ spec, cwd: project, mode: 'ask', mcp: { command: 'node', args: ['conn.js'], env: {} }, ...opts });
  s.on('error', () => {});
  return s.start();
});

await check('OpenCode, bot on: its servers off under mcp.servers, skills denied, project config off, mode rules kept', async () => {
  const { env } = await acp(specOf('opencode.js'), { bot: true });
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.mcp, { servers: { userbox: { enabled: false } } });
  assert.equal(config.permission.skill, 'deny');
  assert.equal(config.permission.question, 'deny');
  assert.equal(config.permission.edit, 'ask');
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
});

await check('OpenCode 1.x config: servers switched off directly under mcp', () => {
  const out = B.acpLaunch('opencode', { env: {} }, { servers: ['userbox'], nested: false });
  assert.deepEqual(JSON.parse(out.env.OPENCODE_CONFIG_CONTENT).mcp, { userbox: { enabled: false } });
});

await check('OpenCode, bot off: as before', async () => {
  const { env } = await acp(specOf('opencode.js'), {});
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
  assert.equal(config.mcp, undefined);
  assert.equal(config.permission.skill, undefined);
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, undefined);
});

await check('Copilot, bot on: built-in, user and project servers off, never Conn\'s', async () => {
  const { argv } = await acp(specOf('copilot.js'), { bot: true });
  assert.ok(argv.includes('--disable-builtin-mcps'));
  const off = argv.flatMap((a, i) => (a === '--disable-mcp-server' ? [argv[i + 1]] : []));
  assert.deepEqual(off.sort(), ['projectbox', 'userbox']);
  assert.ok(argv.includes('--additional-mcp-config'));
});

await check('Copilot, bot off: as before', async () => {
  const { argv } = await acp(specOf('copilot.js'), {});
  assert.ok(!argv.includes('--disable-builtin-mcps') && !argv.includes('--disable-mcp-server'));
});

await check('Grok, bot on: what it borrows from Claude, Codex and Cursor off', async () => {
  const { env } = await acp(specOf('grok.js'), { bot: true });
  for (const k of B.GROK_BORROWED) assert.equal(env[k], 'false', k);
  assert.ok(B.GROK_BORROWED.includes('GROK_CLAUDE_MCPS_ENABLED') && B.GROK_BORROWED.includes('GROK_CLAUDE_SKILLS_ENABLED'));
  const off = await acp(specOf('grok.js'), {});
  assert.equal(off.env.GROK_CLAUDE_MCPS_ENABLED, undefined);
});

await check('Cursor, bot on: started exactly as with bot mode off', async () => {
  const on = await acp(specOf('cursor.js'), { bot: true });
  const off = await acp(specOf('cursor.js'), {});
  assert.deepEqual(on.argv, off.argv);
});

fs.rmSync(home, { recursive: true, force: true });
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('all bot mode checks pass');
process.exit(0);
