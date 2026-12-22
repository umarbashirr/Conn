/* The checks a change needs, and no others.

     node scripts/check.mjs            what the files changed since origin/main reach
     node scripts/check.mjs --all      every check
     node scripts/check.mjs --list     name them and stop
     node scripts/check.mjs history tools   the ones with these words in their name

   A check is picked when it, or anything it imports, reads or names inside the
   repo, changed. A check that drives the app is about more than it imports, so
   it names those files in a comment. Checks run side by side and never get a screen, so nothing
   opens over what the person is doing. One that fails is run again alone, since
   a busy machine fails a timing, and then against the code before the change,
   to tell a break of yours from one that was there. The exit code is 1 only
   for yours. One that was there is still a failure someone should look at. */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'conn-check.json');
const LIMIT_MS = 180_000;
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const names = args.filter((a) => !a.startsWith('--'));

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const cache = (() => { try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return {}; } })();
cache.ms ||= {};

// ------------------------------------------------------- what changed, and since when

const head = git('rev-parse', 'HEAD');
const base = (() => { try { return git('merge-base', 'HEAD', 'origin/main'); } catch { return head; } })();
// How checks did on the code before the change, which only a new base moves.
if (cache.base?.sha !== base) cache.base = { sha: base, was: {} };
const changed = [...new Set([
  ...git('diff', '--name-only', base).split('\n'),
  ...git('ls-files', '--others', '--exclude-standard').split('\n'),
].filter(Boolean))];

// ------------------------------------------------------- what a check reaches

const ENDS = ['', '.js', '.jsx', '.mjs', '.cjs', '.json', '/index.js', '/index.jsx'];
const found = (full) => ENDS.map((e) => full + e).find(isFile) || null;
const STRING = /(['"`])((?:\.{1,2}\/|@\/|src\/|scripts\/|mcp\/|bin\/|\.claude\/|docs\/|docker\/)[^'"`\n$]*)\1/g;
const named = new Map();
const DRIVER = '.claude/skills/verify/';

// Every repo file a file names in a string: its imports, and what it reads.
function namesIn(file) {
  if (named.has(file)) return named.get(file);
  const out = new Set();
  named.set(file, out);
  if (!/\.(js|jsx|mjs|cjs)$/.test(file)) return out;
  const inDriver = path.relative(ROOT, file).startsWith(DRIVER);
  for (const [, , at] of fs.readFileSync(file, 'utf8').matchAll(STRING)) {
    const full = at.startsWith('@/') ? path.join(ROOT, 'src/renderer/ui', at.slice(2))
      : at.startsWith('.') && !at.startsWith('.claude/') ? path.resolve(path.dirname(file), at)
        : path.join(ROOT, at);
    const hit = found(full);
    // The verify driver starts the app, and the app is every file. Followed
    // there, its self-test would run for any change at all.
    if (hit && (!inDriver || path.relative(ROOT, hit).startsWith(DRIVER))) out.add(hit);
  }
  if (inDriver) return out;
  // path.join(ROOT, 'src', 'main', 'x.js') and the like.
  for (const [, list] of fs.readFileSync(file, 'utf8').matchAll(/path\.(?:join|resolve)\(\w+,((?:\s*'[^']+',?)+)\)/g)) {
    const hit = found(path.join(ROOT, ...[...list.matchAll(/'([^']+)'/g)].map((m) => m[1])));
    if (hit) out.add(hit);
  }
  return out;
}

function reach(file) {
  const seen = new Set([file]);
  for (const f of seen) for (const next of namesIn(f)) seen.add(next);
  return [...seen].map((f) => path.relative(ROOT, f));
}

const all = fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => /-check\.m?js$/.test(f)).sort();
const touched = new Set(changed);
// The dependencies themselves are under everything.
const everything = flag('all') || touched.has('package-lock.json');
const picked = names.length ? all.filter((f) => names.some((n) => f.includes(n)))
  : everything ? all
    : all.filter((f) => reach(path.join(ROOT, 'scripts', f)).some((x) => touched.has(x)));

if (!names.length && !everything) console.log(`${changed.length} changed file${changed.length === 1 ? '' : 's'} since ${base.slice(0, 7)}`);
if (flag('list') || !picked.length) {
  console.log(picked.length ? picked.join('\n') : 'no check reaches this change');
  process.exit(0);
}

// ------------------------------------------------------- running them

const startsApp = (file) => reach(path.join(ROOT, 'scripts', file)).includes(`${DRIVER}drive.mjs`);
const build = (root) => execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'ignore' });
const newest = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).reduce((t, e) => (e.isFile() ? Math.max(t, fs.statSync(path.join(e.parentPath, e.name)).mtimeMs) : t), 0);

const env = { ...process.env };
delete env.DISPLAY;
delete env.WAYLAND_DISPLAY;

const live = new Set();
const end = (child) => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const c of live) end(c); cleanUp(); process.exit(130); });

function run(root, file) {
  return new Promise((done) => {
    const began = Date.now();
    // A group of its own, so a check that runs out of time takes what it started with it.
    const child = spawn(process.execPath, [path.join(root, 'scripts', file)], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    live.add(child);
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out = (out + d).slice(-200_000); });
    let late = false;
    const timer = setTimeout(() => { late = true; end(child); }, LIMIT_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      live.delete(child);
      done({ file, ok: code === 0, late, out, ms: Date.now() - began });
    });
  });
}

// The code before the change, with its own renderer build where the check
// starts the app: this build would show the change in both.
let before = null;
function beforeRoot(needsBuild) {
  if (!before) {
    before = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-check-'));
    git('worktree', 'add', '--quiet', '--detach', '--force', before, base);
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(before, 'node_modules'));
  }
  if (needsBuild && !fs.existsSync(path.join(before, 'build', 'renderer', 'index.html'))) {
    build(before);
  }
  return before;
}
function cleanUp() {
  if (!before) return;
  // The link goes first, so nothing can follow it into the real node_modules.
  try { fs.unlinkSync(path.join(before, 'node_modules')); } catch { /* never made */ }
  try { git('worktree', 'remove', '--force', before); } catch { /* left for git worktree prune */ }
  before = null;
}

const lines = (out) => out.split('\n').filter((l) => /^\s*(FAIL|not ok|✗)|Error( \[|:)/.test(l)).slice(0, 6).map((l) => `     ${l.trim().slice(0, 200)}`).join('\n');

// A check that stops at its first failure is known by the error it threw, its
// numbers aside, since a timing is never the same twice.
const fails = (out) => {
  const all = out.split('\n').map((l) => l.trim());
  const said = all.filter((l) => /^FAIL/.test(l)).map((l) => l.split(':')[0]);
  return new Set(said.length ? said : all.filter((l) => /^\w*Error\b/.test(l)).map((l) => l.replace(/[\d.]+/g, '#')));
};

const began = Date.now();
if (picked.some(startsApp)) {
  const built = path.join(ROOT, 'build', 'renderer', 'index.html');
  const source = Math.max(newest(path.join(ROOT, 'src', 'renderer')), newest(path.join(ROOT, 'src', 'shared')));
  if (!isFile(built) || fs.statSync(built).mtimeMs < source) build(ROOT);
}
// Longest first, so the last one to start is not the one everybody waits for.
const queue = [...picked].sort((a, b) => (cache.ms[b] ?? 5000) - (cache.ms[a] ?? 5000));
const results = [];
const width = Math.max(2, Math.min(6, Math.floor(os.cpus().length / 3)));
await Promise.all(Array.from({ length: width }, async () => {
  while (queue.length) results.push(await run(ROOT, queue.shift()));
}));
for (const r of results) cache.ms[r.file] = r.ms;

const mine = [];
const old = [];
for (const first of results.filter((r) => !r.ok).sort((a, b) => a.file.localeCompare(b.file))) {
  const again = first.late ? first : await run(ROOT, first.file);
  if (again.ok) { console.log(`ok   ${first.file} (failed on the busy first pass, passed alone)`); continue; }
  const failure = again.late ? `     ran out of time after ${LIMIT_MS / 1000}s` : lines(again.out) || again.out.trim().split('\n').slice(-4).map((l) => `     ${l}`).join('\n');
  // Nothing before a check that is new, or when there is no change to compare.
  const wasThere = changed.length > 0 && (() => { try { git('cat-file', '-e', `${base}:scripts/${first.file}`); return true; } catch { return false; } })();
  let was = cache.base.was[first.file] || null;
  if (wasThere && !was) {
    const needsBuild = startsApp(first.file);
    try {
      const r = await run(beforeRoot(needsBuild), first.file);
      was = { ok: r.ok, fails: [...fails(r.out)] };
      cache.base.was[first.file] = was;
    } catch (e) { console.log(`     could not run ${first.file} on ${base.slice(0, 7)}: ${e.message.split('\n')[0]}`); }
  }
  // Only the same failures count as there before: a new one beside them is yours.
  const fresh = was && !was.ok ? [...fails(again.out)].filter((l) => !was.fails.includes(l)) : null;
  if (fresh && !fresh.length && fails(again.out).size) old.push([first.file, failure]);
  else mine.push([first.file, fresh?.length ? fresh.map((l) => `     ${l}`).join('\n') : failure]);
}
cleanUp();

fs.mkdirSync(path.dirname(CACHE), { recursive: true });
fs.writeFileSync(CACHE, JSON.stringify(cache));
for (const [file, why] of old) console.log(`OLD  ${file}: fails the same way without this change\n${why}`);
for (const [file, why] of mine) console.log(`FAIL ${file}\n${why}`);
console.log(`${picked.length - mine.length - old.length} passed, ${mine.length} failed${old.length ? `, ${old.length} failing from before` : ''}, ${Math.round((Date.now() - began) / 1000)}s`);
process.exit(mine.length ? 1 : 0);
