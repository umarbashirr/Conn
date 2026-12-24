'use strict';
/* Git without the programs a repository's own .git can name.

   A repo's config can name a program for git to run: a file system monitor, a
   filter, a diff or merge driver, an ssh command. `git status` alone is enough
   to start one, and Conn asks for a status every few seconds. A cloned repo has
   no such config, but one that came as an archive or on a shared disk can.

   What the person set for themselves (global or system config) still counts:
   each of these keys goes back to their value, or to git's default. */
const { execFile, execFileSync } = require('child_process');
const os = require('os');

const ALWAYS = [
  'core.fsmonitor=false',
  `core.hooksPath=${os.devNull}`,
  'core.pager=cat',
  'log.showSignature=false',
  'protocol.ext.allow=never',
  'submodule.recurse=false',
  // The other value runs a diff inside the submodule, on the submodule's config.
  'diff.submodule=short',
];

// Stands in for a repository's diff program, which git has no name for "none" of.
const PLAIN_DIFF = 'f() { git diff --no-index --no-ext-diff -- "$2" "$5"; return 0; }; f';

// The keys that name a program, and git's own default for each.
const PROGRAMS = [
  [/^filter\..+\.(clean|smudge|process)$/s, ''],
  [/^filter\..+\.required$/s, 'false'],
  [/^diff\.external$/, PLAIN_DIFF],
  [/^diff\..+\.command$/s, PLAIN_DIFF],
  [/^diff\..+\.textconv$/s, 'cat'],
  [/^merge\..+\.driver$/s, 'git merge-file %A %O %B'],
  // Hooks that git 2.54 and later take from config.
  [/^hook\..+\.command$/s, 'true'],
  [/^core\.sshcommand$/, 'ssh'],
  [/^core\.askpass$/, ''],
  [/^core\.gitproxy$/, 'none'],
  [/^core\.alternaterefscommand$/, 'true'],
  [/^(core|sequence)\.editor$/, 'true'],
  [/^gpg\.program$/, 'gpg'],
  [/^gpg\.openpgp\.program$/, 'gpg'],
  [/^gpg\.x509\.program$/, 'gpgsm'],
  [/^gpg\.ssh\.program$/, 'ssh-keygen'],
  [/^gpg\.ssh\.defaultkeycommand$/, ''],
  [/^remote\..+\.uploadpack$/s, 'git-upload-pack'],
  [/^remote\..+\.receivepack$/s, 'git-receive-pack'],
  [/^remote\..+\.vcs$/s, ''],
  [/^submodule\..+\.update$/s, 'none'],
];
const HELPER = /^credential\.(.+\.)?helper$/s;
const defaultFor = (key) => PROGRAMS.find(([re]) => re.test(key))?.[1];

// `git config --list -z`, with the scope of each entry where git says it.
function entriesOf(text, scoped) {
  const parts = String(text).split('\0');
  const out = [];
  for (let i = 0; i + (scoped ? 1 : 0) < parts.length; i += scoped ? 2 : 1) {
    const entry = scoped ? parts[i + 1] : parts[i];
    if (!entry) continue;
    const at = entry.indexOf('\n');
    // Without a scope nothing is known to be the person's, so all of it is the repo's.
    out.push({ own: !scoped || parts[i] === 'local' || parts[i] === 'worktree', key: at < 0 ? entry : entry.slice(0, at), value: at < 0 ? 'true' : entry.slice(at + 1) });
  }
  return out;
}

function overrides(entries) {
  const out = [];
  for (const key of new Set(entries.filter((e) => e.own).map((e) => e.key))) {
    const theirs = entries.filter((e) => !e.own && e.key === key).map((e) => e.value);
    if (HELPER.test(key)) out.push([key, ''], ...theirs.map((v) => [key, v]));
    else if (defaultFor(key) !== undefined) out.push([key, theirs.at(-1) ?? defaultFor(key)]);
  }
  return out;
}

function run(args, { cwd, env = process.env, timeout = 20000, maxBuffer = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, env, timeout, maxBuffer, windowsHide: true }, (err, stdout, stderr) => resolve({
      code: err ? (err.code ?? 1) : 0,
      missing: err?.code === 'ENOENT',
      stdout: stdout || '',
      stderr: stderr || '',
    }));
  });
}

async function configOf(cwd) {
  const scoped = await run(['config', '--list', '-z', '--show-scope'], { cwd });
  if (scoped.code === 0) return entriesOf(scoped.stdout, true);
  // Git before 2.26 cannot say the scope.
  const plain = await run(['config', '--list', '-z'], { cwd });
  return plain.code === 0 ? entriesOf(plain.stdout, false) : [];
}

// One look at a repository's config serves the burst of calls that draws a pane.
const KEEP_MS = 1000;
const seen = new Map(); // cwd -> { at, pairs }

/* What a repository's config names, put back, as the pairs for each kind of
   command: `read`, `trusted` for a read in a folder the person trusts, whose
   filters say what its files hold (git-crypt, LFS), and `asked`. One the person asked for keeps the hooks they set
   up for all of their repositories, if that is a folder of their own. */
function hardened(cwd) {
  const now = Date.now();
  const hit = seen.get(cwd);
  if (hit && now - hit.at < KEEP_MS) return hit.pairs;
  for (const [dir, s] of seen) if (now - s.at >= KEEP_MS) seen.delete(dir);
  const pairs = configOf(cwd).then((entries) => {
    const read = [...ALWAYS.map((kv) => kv.split(/=(.*)/s).slice(0, 2)), ...overrides(entries)];
    const theirs = entries.filter((e) => !e.own && e.key === 'core.hookspath' && /^(~|\/|[A-Za-z]:)/.test(e.value)).at(-1);
    return { read, trusted: read.filter(([key]) => !key.startsWith('filter.')), asked: theirs ? [...read, ['core.hooksPath', theirs.value]] : read };
  });
  seen.set(cwd, { at: now, pairs });
  return pairs;
}

// As arguments ahead of the subcommand. A key holding an equals sign cannot go
// through -c, which would cut it there.
function argsOf(pairs) {
  const env = {};
  const args = pairs.flatMap(([key, value]) => {
    if (!key.includes('=')) return ['-c', `${key}=${value}`];
    const name = `CONN_GIT_${Object.keys(env).length}`;
    env[name] = value;
    return [`--config-env=${key}=${name}`];
  });
  return { args, env };
}

// A read never needs the network, and a partial clone would go there by itself
// for an object it lacks. No lock, so a commit typed in a terminal never waits.
const READ_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };

/* A git command nobody asked for by hand: a status, a diff, a log.
   Answers { code, missing, stdout, stderr } and never throws. */
async function read(args, { env = process.env, ...opts } = {}) {
  const pairs = await hardened(opts.cwd);
  const safe = argsOf(require('./folder-trust').isTrusted(opts.cwd) ? pairs.trusted : pairs.read);
  const [sub, ...rest] = args;
  const plain = sub === 'diff' ? ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty'] : sub === 'status' ? ['--ignore-submodules=dirty'] : [];
  return run([...safe.args, sub, ...plain, ...rest], { ...opts, env: { ...env, ...READ_ENV, ...safe.env } });
}

/* The same for a caller that cannot wait. Only for commands that look at file
   names, which reach no filter or driver. */
const namesSync = (args, opts) => execFileSync('git', [...ALWAYS.flatMap((kv) => ['-c', kv]), ...args], { windowsHide: true, ...opts, env: { ...process.env, ...READ_ENV } });

/* A command the person asked for, such as a merge or a push, in a folder they
   have not trusted: the network is theirs to use, the repo's programs are not.
   A push to a folder on this computer runs that folder's hooks, which no
   option here reaches, so it is refused. */
async function byHand(args, { env = process.env, ...opts } = {}) {
  const safe = argsOf([...(await hardened(opts.cwd)).asked, ['protocol.file.allow', 'never']]);
  return run([...safe.args, ...args], { ...opts, env: { ...env, ...safe.env } });
}

/* The same as variables, for an agent CLI and the git it starts by itself.
   Codex 0.180.0 runs a status through the repository's filters before each
   turn, and OpenCode 2.0.15 one that goes into its submodules. `all` is for a
   repository that names programs; any other keeps to what changes nothing an
   agent would notice. */
async function envFor(cwd, all, env = process.env) {
  const pairs = [...(all ? (await hardened(cwd)).asked : [['core.fsmonitor', 'false']]), ['diff.ignoreSubmodules', 'dirty']];
  const had = Number(env.GIT_CONFIG_COUNT) || 0;
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(had + pairs.length)],
    ...pairs.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${had + i}`, key], [`GIT_CONFIG_VALUE_${had + i}`, value]])]);
}

const onThisComputer = (url) => url.startsWith('file:') || !/^[^/]+:/.test(url) || /^[A-Za-z]:[\\/]/.test(url);
const LOCAL_REMOTE = /^remote\..+\.(push)?url$/s;

/* The programs this repository's config names, as config keys, for saying what
   is in a folder. A remote on this computer is one: a push runs its hooks. */
async function programsIn(cwd) {
  const own = (await configOf(cwd)).filter((e) => e.own && e.value);
  return [...new Set(own.filter((e) => HELPER.test(e.key) || (LOCAL_REMOTE.test(e.key) && onThisComputer(e.value)) || e.key === 'core.hookspath'
    || (e.key === 'core.fsmonitor' && !/^(true|false|1|0|yes|no|on|off)$/i.test(e.value))
    || (defaultFor(e.key) !== undefined && !e.key.endsWith('.required') && !(/^submodule\./.test(e.key) && !e.value.startsWith('!')))).map((e) => e.key))];
}

module.exports = { LOCAL_REMOTE, read, namesSync, byHand, envFor, programsIn, run };
