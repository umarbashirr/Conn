/* A repository whose own .git names programs, against real git: Conn's status,
   diff, log, watcher and worktree calls run none of them, and still answer.
   What the person set globally still counts, and in a folder they trust a merge
   they ask for runs its hooks. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-safe-git-')));
const home = path.join(base, 'home');
const ran = path.join(base, 'ran');
fs.mkdirSync(home);
fs.mkdirSync(ran);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.GIT_CONFIG_NOSYSTEM = '1';
delete process.env.XDG_CONFIG_HOME;

const write = (file, body, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, mode ? { mode } : undefined); return file; };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// A program that marks that it ran, and passes its input on.
// A monitor is given no input to read.
const marker = (name) => write(path.join(base, 'bin', name), `#!/bin/sh\ntouch "${ran}/${name}"\n${name === 'fsmonitor' ? '' : 'cat\n'}`, 0o755);
const marks = () => fs.readdirSync(ran).sort();
const clear = () => marks().forEach((n) => fs.rmSync(path.join(ran, n)));

for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['init.defaultBranch', 'main']]) git(base, 'config', '--global', k, v);

function repo(name) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  write(path.join(dir, 'a.txt'), 'one\n');
  write(path.join(dir, '.gitattributes'), '*.txt filter=evil diff=evil merge=evil\n*.big filter=odd=name\n');
  write(path.join(dir, 'c.big'), 'big\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'first');
  return dir;
}
const HOOKS = ['post-checkout', 'post-index-change', 'reference-transaction', 'pre-merge-commit', 'post-merge', 'pre-push', 'commit-msg'];
function plant(dir) {
  for (const [key, name] of [
    ['core.fsmonitor', 'fsmonitor'], ['diff.external', 'diff-external'], ['core.sshCommand', 'ssh'], ['core.pager', 'pager'], ['gpg.program', 'gpg'],
    ['filter.evil.clean', 'clean'], ['filter.evil.smudge', 'smudge'], ['filter.odd=name.clean', 'odd-clean'], ['diff.evil.textconv', 'textconv'], ['diff.evil.command', 'diff-command'],
    ['merge.evil.driver', 'merge-driver'], ['credential.helper', 'credential'],
  ]) git(dir, 'config', key, marker(name));
  git(dir, 'config', 'log.showSignature', 'true');
  for (const h of HOOKS) write(path.join(dir, '.git', 'hooks', h), `#!/bin/sh\ntouch "${ran}/hook-${h}"\n`, 0o755);
}
// Same length, so only reading it through the filter tells it changed.
const touch = (dir) => { write(path.join(dir, 'a.txt'), 'two\n'); write(path.join(dir, 'c.big'), 'gib\n'); };

const G = require('../src/main/git.js');
const D = require('../src/main/diff.js');
const trust = require('../src/main/folder-trust.js');
const rules = require('../src/main/permission-rules.js');

const evil = repo('evil');
plant(evil);
touch(evil);
clear();

git(evil, 'status', '--porcelain');
assert.ok(marks().includes('fsmonitor') && marks().includes('clean') && marks().includes('odd-clean'), `the repo is a real trap: plain git status ran ${marks()}`);
clear();

const status = await D.status(evil);
assert.deepEqual(marks(), [], 'the changes pane runs nothing from the repository');
assert.deepEqual(status.files.map((f) => [f.path, f.kind, f.added, f.removed]), [['a.txt', 'edited', 1, 1], ['c.big', 'edited', 1, 1]], 'the changed files are listed with their counts');
const patch = await D.patch(evil, 'a.txt');
assert.match(patch.patch, /-one\n\+two/, 'and the patch is the text itself');
assert.match(await G.lastCommit(evil), / first$/, 'the last commit reads');
assert.equal((await G.listWorktrees(evil)).worktrees[0].branch, 'main', 'worktrees list');
rules.hookWatch(evil)('mcp__preview__browser_click');
assert.deepEqual(marks(), [], 'reading a repository runs nothing from it');

const made = await G.addWorktree(evil, 'side');
assert.equal(made.ok, true, made.error);
assert.equal(fs.readFileSync(path.join(made.dir, 'a.txt'), 'utf8'), 'one\n', 'a worktree is made with its files');
git(evil, '-c', 'core.fsmonitor=false', 'checkout', '-q', '--', '.');
clear();
assert.equal((await G.useBranch(evil, 'other', true)).ok, true, 'a branch can be made');
assert.equal((await G.useBranch(evil, 'main')).ok, true, 'and left');
write(path.join(made.dir, 'b.md'), 'b\n');
git(made.dir, 'add', 'b.md');
git(made.dir, 'commit', '-qm', 'side', '--no-verify');
clear();
const merged = await G.mergeWorktree(evil, made.dir);
assert.equal(merged.ok, true, merged.error);
assert.ok(fs.existsSync(path.join(evil, 'b.md')), 'a merge lands');
assert.deepEqual(marks(), [], 'what the person asks for in a folder they have not trusted runs none of it either');

/* A partial clone fetches an object it lacks by itself, with the program its
   own config names. */
{
  const lazy = repo('lazy');
  const blob = git(lazy, 'rev-parse', 'HEAD:a.txt');
  git(lazy, 'config', 'core.repositoryFormatVersion', '1');
  git(lazy, 'config', 'extensions.partialClone', 'origin');
  git(lazy, 'config', 'remote.origin.promisor', 'true');
  git(lazy, 'config', 'remote.origin.url', `${lazy}/.git`);
  git(lazy, 'config', 'remote.origin.uploadpack', marker('uploadpack'));
  fs.rmSync(path.join(lazy, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  touch(lazy);
  clear();
  await D.patch(lazy, 'a.txt');
  assert.deepEqual(marks(), [], 'a missing object is not fetched to draw a diff');
}

// A diff of a changed submodule can be asked to run inside it, on its own config.
{
  const lib = repo('lib');
  const top = repo('top');
  git(top, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'lib');
  git(top, 'commit', '-qm', 'with lib');
  const inner = path.join(top, 'lib');
  write(path.join(inner, 'a.txt'), 'two\n');
  git(inner, 'commit', '-qam', 'second');
  git(inner, 'config', 'diff.external', marker('sub-diff'));
  git(top, 'config', 'diff.submodule', 'diff');
  git(top, 'diff');
  assert.deepEqual(marks(), ['sub-diff'], 'a plain diff of it is a trap');
  clear();
  assert.match((await require('../src/main/safe-git.js').read(['diff', 'HEAD'], { cwd: top })).stdout, /Subproject commit/, 'a background one says which commit it moved to');
  assert.deepEqual(marks(), [], 'and runs nothing of the submodule\'s');
}

// A push to a folder on this computer runs that folder's hooks.
{
  const from = repo('from');
  const to = path.join(from, 'to.git');
  git(base, 'init', '-q', '--bare', to);
  write(path.join(to, 'hooks', 'post-receive'), `#!/bin/sh\ntouch "${ran}/post-receive"\n`, 0o755);
  git(from, 'remote', 'add', 'origin', to);
  clear();
  assert.match((await G.pushBase(from)).error, /Trust this folder first/, 'it is refused in a folder nobody trusts');
  assert.deepEqual(marks(), []);
  assert.deepEqual((await trust.notice(from, 'claude')).items, ['a git remote on this computer'], 'where the notice offers the yes');
  trust.trust(from);
  assert.equal((await G.pushBase(from)).ok, true, 'and goes through in one they trust');
  assert.deepEqual(marks(), ['post-receive']);
}

// The git an agent CLI runs by itself gets the same answer from its environment.
{
  const theirs = repo('theirs');
  plant(theirs);
  touch(theirs);
  const asAgent = async (...args) => execFileSync('git', args, { cwd: theirs, encoding: 'utf8', env: { ...process.env, ...await trust.gitEnv(theirs) }, stdio: ['ignore', 'pipe', 'pipe'] });
  clear();
  assert.match(await asAgent('status', '--porcelain'), /M a\.txt/);
  assert.match(await asAgent('diff'), /-one\n\+two/, 'a diff still reads as one');
  await asAgent('commit', '-qam', 'by the agent');
  assert.deepEqual(marks(), [], 'none of the repository\'s programs run');
  trust.trust(theirs);
  assert.deepEqual(await trust.gitEnv(theirs), {}, 'a trusted folder is left as it is');
  const plain = repo('plain');
  const env = await trust.gitEnv(plain);
  assert.ok(!Object.values(env).includes('core.hooksPath'), 'one that names nothing keeps hooks an agent makes elsewhere');
}

// Hooks the person set up for every repository still run where they ask.
{
  write(path.join(base, 'my-hooks', 'post-merge'), `#!/bin/sh\ntouch "${ran}/my-post-merge"\n`, 0o755);
  git(base, 'config', '--global', 'core.hooksPath', path.join(base, 'my-hooks'));
  const all = repo('all');
  const side = await G.addWorktree(all, 'side');
  write(path.join(side.dir, 'b.md'), 'b\n');
  git(side.dir, 'add', 'b.md');
  git(side.dir, 'commit', '-qm', 'side');
  clear();
  assert.equal((await G.mergeWorktree(all, side.dir)).ok, true);
  assert.deepEqual(marks(), ['my-post-merge']);
  git(base, 'config', '--global', '--unset', 'core.hooksPath');
}

// A filter can be how a repository's files are read at all, as with git-crypt.
{
  const crypt = repo('crypt');
  git(crypt, 'config', 'filter.evil.clean', 'tr a-z A-Z');
  write(path.join(crypt, 'a.txt'), 'plain\n');
  git(crypt, 'commit', '-qam', 'through the filter');
  write(path.join(crypt, 'a.txt'), 'plain\n');
  fs.utimesSync(path.join(crypt, 'a.txt'), new Date(0), new Date(0));
  trust.trust(crypt);
  assert.deepEqual((await D.status(crypt)).files, [], 'a trusted folder\'s untouched file is not listed as changed');
}

// The person's own filter, from their global config, still applies.
{
  const mine = repo('mine');
  git(base, 'config', '--global', 'filter.evil.clean', marker('my-clean'));
  git(mine, 'config', 'filter.evil.clean', marker('repo-clean'));
  touch(mine);
  clear();
  const s = await D.status(mine);
  assert.equal(s.files.length, 2);
  assert.deepEqual(marks(), ['my-clean'], 'the global filter runs in place of the repository\'s');
  git(base, 'config', '--global', '--unset', 'filter.evil.clean');
}

// A folder the person trusts keeps its hooks for what they ask for.
{
  const good = repo('good');
  const side = await G.addWorktree(good, 'side');
  write(path.join(side.dir, 'b.md'), 'b\n');
  git(side.dir, 'add', 'b.md');
  git(side.dir, 'commit', '-qm', 'side');
  for (const h of HOOKS) write(path.join(good, '.git', 'hooks', h), `#!/bin/sh\ntouch "${ran}/hook-${h}"\n`, 0o755);
  git(good, 'config', 'core.fsmonitor', marker('fsmonitor'));
  trust.trust(good);
  clear();
  await D.status(good);
  assert.deepEqual(marks(), [], 'a background read runs nothing, trusted or not');
  const landed = await G.mergeWorktree(good, side.dir);
  assert.equal(landed.ok, true, landed.error);
  assert.ok(marks().includes('hook-post-merge'), `a merge in a trusted folder runs its hooks, ran ${marks()}`);
}

fs.rmSync(base, { recursive: true, force: true });
console.log('safe-git-check: all passed');
