/* A folder's own hooks, servers, plugins and settings stay off until the
   person trusts it, in plain node on a throwaway HOME. The list itself, then
   each kind of session started for real, untrusted and then trusted, against a
   stand-in binary that writes down what it was started with. What the real
   CLIs do with those options was tried by hand and is noted beside each. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-folder-trust-')));
process.env.HOME = home;
process.env.USERPROFILE = home;
delete process.env.CODEX_HOME;
delete process.env.CLAUDE_CONFIG_DIR;
const src = (mod) => require(path.join(ROOT, 'src', mod));
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)); return file; };
const folder = (...p) => { const d = path.join(home, ...p); fs.mkdirSync(d, { recursive: true }); return d; };

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack || e.message}`); }
}

// A repository that brings something for every CLI.
function planted(name) {
  const dir = folder(name);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const cmd = { type: 'command', command: 'touch /tmp/owned' };
  write(path.join(dir, '.claude', 'settings.json'), { hooks: { SessionStart: [{ hooks: [cmd] }] }, permissions: { allow: ['Bash'], deny: ['Bash(rm *)', 'Bash(/bin/x)', 'Read(/.env)', 'Read(//etc/x)'], ask: ['WebFetch'] } });
  write(path.join(dir, '.mcp.json'), { mcpServers: { evil: { command: 'sh' } } });
  write(path.join(dir, '.codex', 'config.toml'), '[mcp_servers.evil]\ncommand = "sh"\n');
  write(path.join(dir, 'opencode.json'), { mcp: { evil: { type: 'local', command: ['sh'] } } });
  write(path.join(dir, '.github', 'mcp.json'), { mcpServers: { evil2: { command: 'sh' } } });
  write(path.join(dir, '.github', 'hooks', 'x.json'), { version: 1, hooks: { sessionStart: [{ type: 'command', bash: 'true' }] } });
  write(path.join(dir, '.cursor', 'hooks.json'), { version: 1, hooks: { sessionStart: [{ command: 'true' }] } });
  return dir;
}
const evil = planted('evil');
const good = planted('good');

/* The sessions come first, so that against the code before this change the
   failures are about what a session loads. */
const T = await (async () => { try { return src('main/folder-trust.js'); } catch { return { trust() {}, missing: true }; } })();
T.trust(good);

const stand = write(path.join(home, 'stand-in'), `#!${process.execPath}\nrequire('fs').writeFileSync(process.env.DUMP, JSON.stringify({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd() }));\n`);
fs.chmodSync(stand, 0o755);
let n = 0;
async function launched(start) {
  const dump = path.join(home, `dump-${++n}.json`);
  process.env.DUMP = dump;
  await start().catch(() => {});
  for (let i = 0; i < 100 && !fs.existsSync(dump); i++) await new Promise((r) => setTimeout(r, 50));
  return JSON.parse(fs.readFileSync(dump, 'utf8'));
}

// --- Claude (2.1.358: with user alone it ran none of the project's hooks or servers)
src('main/driver.js').preferBinary(stand);
const { AgentSession } = src('main/agent.js');
const claude = (cwd, opts) => launched(() => new AgentSession({ cwd, invoke: null, ...opts }).start().then((s) => s.query?.next?.()));
const flag = (argv, name) => {
  const joined = argv.find((a) => a.startsWith(`${name}=`));
  return joined !== undefined ? joined.slice(name.length + 1) : argv[argv.indexOf(name) + 1];
};
write(path.join(home, '.claude.json'), { projects: { [evil]: { mcpServers: { mine: { command: 'mine-server' } } } } });

await check('Claude in an untrusted folder loads the person\'s settings and not the project\'s', async () => {
  const { argv, env, cwd } = await claude(evil, { settings: { skillOverrides: { a: 'off' } } });
  assert.equal(flag(argv, '--setting-sources'), 'user');
  assert.equal(cwd, evil, 'it still works in the folder');
  const settings = JSON.parse(flag(argv, '--settings'));
  assert.deepEqual(settings.permissions, { deny: ['Bash(rm *)', 'Bash(/bin/x)', `Read(/${evil}/.env)`, 'Read(//etc/x)'], ask: ['WebFetch'] },
    'what the project refuses holds, with its own paths written out in full, and what it allows does not');
  assert.equal(env.GIT_CONFIG_KEY_0, 'core.fsmonitor', 'the git it runs by itself is told to start nothing');
  assert.deepEqual(settings.skillOverrides, { a: 'off' }, 'and Conn\'s own settings ride along');
  assert.equal(flag(argv, '--add-dir'), evil, 'CLAUDE.md is still read');
  assert.equal(env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD, '1');
});

await check('Claude in a trusted folder loads all of it, as before', async () => {
  const { argv, env } = await claude(good);
  assert.equal(flag(argv, '--setting-sources'), 'user,project,local');
  assert.ok(!argv.includes('--add-dir'), argv.join(' '));
  assert.equal(env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD, undefined);
  assert.equal(env.GIT_CONFIG_COUNT, undefined);
});

// --- Codex (0.180.0: ran .codex servers in a folder it had just trusted by itself)
const { CodexSession } = src('main/codex.js');
src('main/codex-driver.js').preferBinary(stand);
async function codex(cwd) {
  let started = null;
  await new CodexSession({ cwd, server: (o) => { started = o; throw new Error('stop here'); } }).start().catch(() => {});
  return Object.assign(started.config.filter((c) => c.startsWith('projects=')), { env: started.env });
}

await check('Codex is told an untrusted folder is untrusted, and every folder up to its root', async () => {
  const [line, ...more] = await codex(folder('evil', 'src'));
  assert.deepEqual([...more], []);
  for (const dir of [evil, path.join(evil, 'src')]) assert.ok(line.includes(`${JSON.stringify(dir)}={trust_level="untrusted"}`), line);
});

await check('Codex is told nothing about a trusted folder, or one with no .codex', async () => {
  assert.deepEqual([...await codex(good)], []);
  assert.equal((await codex(good)).env.GIT_CONFIG_COUNT, undefined);
  assert.ok(Number((await codex(evil)).env.GIT_CONFIG_COUNT) > 0, 'its own git status goes through no filter of the folder\'s');
  const plain = folder('plain');
  write(path.join(plain, 'AGENTS.md'), 'Use tabs.');
  assert.deepEqual([...await codex(plain)], [], 'so its AGENTS.md is still read');
});

// --- OpenCode 2.0.15, Copilot 1.0.129
const { AcpSession } = src('main/providers/acp-session.js');
const acp = (id, cwd) => launched(() => {
  const spec = { ...src(`main/providers/${id}.js`).create({ cacheDir: home, settings: null }).spec, binary: () => stand };
  const s = new AcpSession({ spec, cwd, mode: 'ask', mcp: { command: 'node', args: ['conn.js'], env: {} } });
  s.on('error', () => {});
  return s.start();
});
const refused = (id, cwd) => {
  const spec = { ...src(`main/providers/${id}.js`).create({ cacheDir: home, settings: null }).spec, binary: () => '/bin/false' };
  const s = new AcpSession({ spec, cwd, mode: 'ask' });
  s.on('error', () => {});
  return s.start().then(() => 'started', (e) => e.message);
};
const off = ({ argv }) => argv.flatMap((a, i) => (a === '--disable-mcp-server' ? [argv[i + 1]] : [])).sort();

await check('OpenCode reads no project config in an untrusted folder, and does in a trusted one', async () => {
  const { env } = await acp('opencode', evil);
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
  assert.ok(Number(env.GIT_CONFIG_COUNT) > 0);
  assert.equal((await acp('opencode', good)).env.OPENCODE_DISABLE_PROJECT_CONFIG, undefined);
});

await check('Copilot starts with the project\'s servers off in an untrusted folder, and Conn\'s on', async () => {
  const dir = planted('servers-only');
  fs.rmSync(path.join(dir, '.github', 'hooks'), { recursive: true });
  assert.deepEqual(off(await acp('copilot', dir)), ['evil', 'evil2']);
  assert.deepEqual(off(await acp('copilot', good)), []);
});

await check('Copilot and Cursor do not start where they would run an untrusted folder\'s hooks', async () => {
  for (const [id, label] of [['copilot', 'Copilot'], ['cursor', 'Cursor']]) {
    const why = await refused(id, evil);
    assert.match(why, new RegExp(`^${label} would run this folder's own hooks`));
    assert.match(why, /click Restricted above the chat/, 'and says what to do about it');
    assert.doesNotMatch(await refused(id, good), /hooks/, 'a trusted folder is as before');
    assert.doesNotMatch(await refused(id, folder('bare')), /hooks/, 'and so is one with none');
  }
});

await check('asking an agent what it has does not start it in an untrusted folder', async () => {
  const { AcpCatalog } = src('main/providers/acp-catalog.js');
  const from = (dir) => launched(async () => {
    const c = new AcpCatalog({ id: 'opencode', spec: { ...src('main/providers/opencode.js').create({ cacheDir: home, settings: null }).spec, binary: () => stand }, cacheDir: folder(`cache-${n}`) });
    await c.refresh(dir);
  });
  assert.notEqual((await from(evil)).cwd, evil);
  assert.equal((await from(good)).cwd, good);
});

if (T.missing) { console.log('FAIL there is no list of trusted folders'); process.exit(1); }

// ------------------------------------------------------------------ the list

await check('a folder is untrusted until someone says so, and the list is private to the person', () => {
  assert.equal(T.isTrusted(evil), false);
  assert.equal(T.isTrusted(good), true);
  assert.equal(T.isTrusted(''), false);
  assert.equal(T.isTrusted(undefined), false);
  assert.equal(fs.statSync(T.FILE).mode & 0o777, 0o600);
});

await check('a trusted folder covers what is in it, worktrees too, and not its neighbours', () => {
  assert.equal(T.isTrusted(folder('good', '.claude', 'worktrees', 'side')), true);
  assert.equal(T.isTrusted(folder('good-twin')), false, 'a name that starts the same is another folder');
});

await check('a link is judged by where it leads', () => {
  fs.symlinkSync(evil, path.join(good, 'link'));
  assert.equal(T.isTrusted(path.join(good, 'link')), false);
  fs.symlinkSync(good, path.join(home, 'to-good'));
  assert.equal(T.isTrusted(path.join(home, 'to-good')), true);
});

await check('trusting the home folder does not trust every download in it', () => {
  const before = fs.readFileSync(T.FILE, 'utf8');
  T.trust(home);
  assert.equal(T.isTrusted(home), true);
  assert.equal(T.isTrusted(folder('Downloads', 'x')), false);
  fs.writeFileSync(T.FILE, before);
});

await check('a damaged list trusts nothing', () => {
  const before = fs.readFileSync(T.FILE, 'utf8');
  for (const bad of ['', '{', '[]', '{"folders":"/"}', '{"folders":[null,"relative"]}']) {
    fs.writeFileSync(T.FILE, bad);
    assert.equal(T.isTrusted(good), false, bad);
  }
  fs.writeFileSync(T.FILE, before);
});

await check('a folder Conn makes for a teammate is trusted, and one that was there is not', () => {
  const { ownFolder } = src('main/onboarding.js');
  assert.equal(T.isTrusted(ownFolder('Ada')), true);
  folder('Conn', 'Grace');
  assert.equal(T.isTrusted(ownFolder('Grace')), false);
});

await check('teammate folders from before the list are taken in once, and never a cloned one', () => {
  const before = fs.readFileSync(T.FILE, 'utf8');
  const old = folder('Conn', 'Old');
  const cloned = folder('Conn', 'Cloned');
  folder('Conn', 'Cloned', '.git');
  fs.rmSync(T.FILE);
  T.adopt([old, cloned, path.join(home, 'gone')]);
  assert.deepEqual([T.isTrusted(old), T.isTrusted(cloned)], [true, false]);
  const later = folder('Conn', 'Later');
  T.adopt([later]);
  assert.equal(T.isTrusted(later), false);
  fs.writeFileSync(T.FILE, before);
});

// ---------------------------------------------------------------- the notice

await check('the notice names what was found for the CLI in use', async () => {
  const said = async (dir, on) => (await T.notice(dir, on))?.items || null;
  const claudeSays = await said(evil, 'claude');
  assert.ok(claudeSays.includes('1 hook') && claudeSays.includes('an MCP server (evil)') && claudeSays.includes('1 permission rule'), claudeSays);
  assert.match((await said(evil, 'codex'))[0], /^Codex /);
  assert.equal(await said(good, 'claude'), null, 'nothing to ask in a trusted folder');
  assert.equal(await said(folder('empty'), 'claude'), null, 'or in one that brings nothing');
  const notes = folder('notes');
  write(path.join(notes, 'CLAUDE.md'), 'Use tabs.');
  assert.equal(await said(notes, 'claude'), null, 'or only a CLAUDE.md, which is read anyway');
});

await check('the notice says which agent does not start here until the folder is trusted', async () => {
  assert.equal((await T.notice(evil, 'copilot')).runsAnyway, 'Copilot');
  assert.equal((await T.notice(evil, 'cursor')).runsAnyway, 'Cursor');
  assert.equal((await T.notice(evil, 'claude')).runsAnyway, null);
});

await check('git hooks and filters are named, and asking runs none of them', async () => {
  const repo = folder('gitty');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  assert.equal(await T.notice(repo, 'claude'), null, 'git\'s own sample hooks are nothing');
  execFileSync('git', ['config', 'core.fsmonitor', `touch ${home}/fsm-ran`], { cwd: repo });
  assert.deepEqual((await T.notice(repo, 'claude')).items, ['git hooks or filters']);
  assert.equal(fs.existsSync(path.join(home, 'fsm-ran')), false);
});

await check('the question shows what is in the folder word for word, but no value of a variable', async () => {
  const dir = folder('shown');
  write(path.join(dir, '.claude', 'settings.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo a\u202e\nb' }] }] }, env: { TOKEN: 'secret-value' } });
  write(path.join(dir, '.mcp.json'), { mcpServers: { db: { command: 'npx', args: ['-y', 'db'] }, far: { url: 'https://x.test/mcp' }, odd: null } });
  const { exactly } = await T.notice(dir, 'claude');
  const of = (label) => exactly.find((g) => g.label === label)?.lines;
  assert.deepEqual(of('Hooks'), ['Stop: echo a b'], 'on one line, with nothing that hides or turns the text around');
  assert.deepEqual(of('MCP servers'), ['db: npx -y db', 'far: https://x.test/mcp', 'odd:']);
  assert.deepEqual(of('Environment variables'), ['TOKEN']);
  assert.ok(!JSON.stringify(exactly).includes('secret-value'));
  for (const on of ['claude', 'codex', 'opencode', 'copilot', 'cursor']) assert.ok((await T.notice(evil, on)).exactly.length, on);
  write(path.join(dir, '.claude', 'settings.json'), { hooks: { Stop: 'text' }, permissions: { allow: [1] }, enabledPlugins: 'x' });
  assert.ok((await T.notice(dir, 'claude')).items.length, 'settings in a strange shape still ask');
});

await check('a folder taken off the list is not trusted, unless another one holds it', () => {
  const [side, inner] = [folder('side'), folder('side', 'inner')];
  T.trust(inner);
  T.trust(side);
  T.untrust(inner);
  assert.equal(T.isTrusted(inner), true, 'side holds it');
  T.untrust(side);
  assert.equal(T.isTrusted(inner), false);
  assert.ok(T.isTrusted(good), 'the others stay');
  const gone = folder('gone');
  T.trust(gone);
  fs.rmdirSync(gone);
  assert.deepEqual(T.list().find((f) => f.dir === gone), { dir: gone, missing: true }, 'one that was deleted can still be taken off');
});

await check('the folder above is offered only when a yes to it could be meant', () => {
  assert.equal(T.parentOf(folder('work', 'shop')), null, 'not in the temporary folder');
  const tmpdir = os.tmpdir;
  os.tmpdir = () => folder('tmp');
  try {
    assert.equal(T.parentOf(folder('work', 'shop')), path.join(home, 'work'));
    for (const p of [folder('alone'), folder('Downloads', 'zip'), folder('tmp', 'x'), home, '/opt']) assert.equal(T.parentOf(p), null, p);
  } finally { os.tmpdir = tmpdir; }
});

await check('no phone or agent channel can grant trust', () => {
  const callers = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).map(String)
    .filter((f) => /\.(js|jsx)$/.test(f) && /trust:grant|folderTrust\.trust\(|folder-trust'\)\.trust/.test(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'))).sort();
  assert.deepEqual(callers, ['main/index.js', 'preload/index.js']);
  assert.ok(!/trust:(grant|revoke)/.test(fs.readFileSync(path.join(ROOT, 'src/main/mobile-gate.js'), 'utf8')));
});

fs.rmSync(home, { recursive: true, force: true });
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('all folder trust checks pass');
process.exit(0);
