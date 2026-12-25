/* No secret on a command line, which every account on the computer can read.
   Each agent that takes Conn's MCP servers some way of its own is started for
   real against a stand-in that writes down its command line, with fake secrets
   in the bridge's environment and in a server the person added. The agent must
   still be handed both servers whole. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-argv-check-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
delete process.env.CODEX_HOME;
os.homedir = () => home;
const src = (mod) => require(path.join(ROOT, 'src/main', mod));
const cwd = path.join(home, 'project');
fs.mkdirSync(cwd);

const SECRETS = { CONN_TOKEN: 'FAKE-bridge-token', CONN_VAULT_CAPABILITY: 'FAKE-vault-capability' };
const mcp = { command: 'node', args: ['conn.js'], env: {} };
const shared = [{ name: 'db', command: 'npx', args: ['some-mcp', '--url=FAKE-in-args'], env: { DB_PASSWORD: 'FAKE-db-password' } }];
const given = (servers, own) => {
  if (own) assert.deepEqual([servers.conn.command, servers.conn.env.CONN_TOKEN, servers.conn.env.CONN_VAULT_CAPABILITY], ['node', ...Object.values(SECRETS)]);
  assert.deepEqual([servers.db.command, servers.db.args, servers.db.env], ['npx', shared[0].args, shared[0].env]);
};

const stand = (name, target, env = {}) => {
  const file = path.join(home, name);
  const lines = Object.entries(env).map(([k, v]) => `export ${k}='${v}'\n`).join('');
  fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > '${file}.argv'\n${lines}exec '${process.execPath}' '${target}' "$@"\n`, { mode: 0o755 });
  return file;
};
const argvOf = (file) => fs.readFileSync(`${file}.argv`, 'utf8').split('\n').filter(Boolean);
const clean = (argv) => assert.ok(!argv.join(' ').includes('FAKE-'), `a secret is on the command line: ${argv.filter((a) => a.includes('FAKE-')).join(' ').slice(0, 200)}`);
const until = async (fn) => { for (let i = 0; i < 150; i += 1) { if (fn()) return; await new Promise((r) => setTimeout(r, 50)); } };
// A file the command line names: this person's alone, and gone with the session.
const handed = (file) => {
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  return JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers;
};
const pass = (name) => console.log(`PASS ${name}`);

try {
  {
    const told = path.join(home, 'thread.json');
    const bin = stand('codex', path.join(ROOT, 'scripts/mock-codex-cli.js'), { MOCK_CODEX_THREAD_FILE: told });
    const row = src('providers/codex.js').create({ cacheDir: path.join(home, 'cache') });
    src('codex-driver.js').preferBinary(bin);
    const s = row.createSession({ cwd, mode: 'ask', mcp, bridgeEnv: SECRETS, shared });
    s.on('error', () => {});
    await s.start();
    s.stop();
    clean(argvOf(bin));
    const { config } = JSON.parse(fs.readFileSync(told, 'utf8'));
    given({ conn: config['mcp_servers.conn'], db: config['mcp_servers.db'] }, true);
    pass('Codex hears of the servers over stdin');
  }
  {
    const bin = stand('copilot', path.join(ROOT, 'scripts/stub-acp-agent.mjs'), { STUB_ACP_NAME: 'copilot' });
    const row = src('providers/copilot.js').create({ cacheDir: path.join(home, 'cache') });
    row.preferBinary(bin);
    const s = row.createSession({ cwd, mode: 'ask', mcp, bridgeEnv: SECRETS, shared });
    s.on('error', () => {});
    await s.start();
    const argv = argvOf(bin);
    clean(argv);
    const file = argv[argv.indexOf('--additional-mcp-config') + 1].replace(/^@/, '');
    given(handed(file), true);
    s.stop();
    await until(() => !fs.existsSync(file));
    assert.ok(!fs.existsSync(file), 'the file outlives the session');
    pass('Copilot reads them from a private file');
  }
  for (const [cliVersion, old] of [['2.1.325', true], ['2.1.326', false]]) {
    const bin = stand(`claude-${cliVersion}`, path.join(home, 'wait.js'));
    fs.writeFileSync(path.join(home, 'wait.js'), 'process.stdin.resume(); process.stdin.on("end", () => process.exit(0));\n');
    src('driver.js').preferBinary(bin);
    const { AgentSession } = src('agent.js');
    const s = new AgentSession({ cwd, invoke: null, shared, cliVersion });
    s.on('error', () => {});
    await s.start();
    await until(() => fs.existsSync(`${bin}.argv`));
    const argv = argvOf(bin);
    clean(argv);
    const at = argv.indexOf('--mcp-config');
    assert.equal(at >= 0, old, argv.join(' '));
    const file = old && argv[at + 1];
    if (old) given(handed(file));
    s.stop();
    if (old) await until(() => !fs.existsSync(file));
    assert.ok(!old || !fs.existsSync(file), 'the file outlives the session');
    pass(`Claude ${cliVersion} ${old ? 'reads them from a private file' : 'hears of them over stdin'}`);
  }
} finally { fs.rmSync(home, { recursive: true, force: true }); }
process.exit(0);
