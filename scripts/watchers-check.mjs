/* Watchers, in plain node against the real modules on a throwaway HOME
   (docs/plans/teammates/specs/14-watchers.md).

   Each kind's fingerprint on a real source: a folder, a file and a git
   repository in a temp dir, a page and a feed from a server on 127.0.0.1.
   A real change moves the print and a no-op touch does not. Then main's
   module with a stand-in window: the first check is a baseline, a change
   wakes once with what changed in the message, a failing source records the
   error and backs off, two processes do not wake twice, merge by id, a
   corrupt file set aside. Last, the timing of one pass over 50 folder
   watchers. Exits 1 on any failure. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-watchers-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

const src = (mod) => require(path.join(ROOT, 'src', mod));
const W = src('shared/watcher.js');
const R = src('shared/routine.js');
const { createWatchers, readWatchers, pageLines, feedItems, KINDS } = src('main/watchers.js');

let passed = 0;
const failures = [];
const check = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const MIN = 60 * 1000;
const dir = (name) => fs.mkdtempSync(path.join(home, `${name}-`));
const print = (kind, source, prev = null) => KINDS[kind].fingerprint(source, prev, { home });
// A touch that leaves the content as it was: a newer mtime, same bytes.
const touch = (file) => { const t = new Date(Date.now() + 5000); fs.utimesSync(file, t, t); };

// ------------------------------------------------------------ the kinds

await check('folder-print-moves-on-change-not-on-touch', async () => {
  const d = dir('folder');
  fs.writeFileSync(path.join(d, 'a.txt'), 'one');
  fs.mkdirSync(path.join(d, 'sub'));
  fs.writeFileSync(path.join(d, 'sub', 'b.txt'), 'two');
  fs.mkdirSync(path.join(d, '.git'));
  fs.writeFileSync(path.join(d, '.git', 'index'), 'x');
  const a = await print('folder', { kind: 'folder', path: d });
  touch(path.join(d, 'a.txt'));
  touch(path.join(d, 'sub', 'b.txt'));
  const b = await print('folder', { kind: 'folder', path: d }, a);
  assert.equal(b.print, a.print, 'a touch moved the print');
  fs.writeFileSync(path.join(d, '.git', 'index'), 'y');
  assert.equal((await print('folder', { kind: 'folder', path: d }, b)).print, a.print, '.git is not watched');
  fs.writeFileSync(path.join(d, 'sub', 'b.txt'), 'three');
  fs.writeFileSync(path.join(d, 'c.md'), 'new');
  fs.rmSync(path.join(d, 'a.txt'));
  const c = await print('folder', { kind: 'folder', path: d }, b);
  assert.notEqual(c.print, a.print);
  assert.match(c.summary, /1 file added: c\.md/);
  assert.match(c.summary, /1 file changed: sub\/b\.txt/);
  assert.match(c.summary, /1 file removed: a\.txt/);
});

await check('folder-print-reads-a-tilde-path', async () => {
  const d = dir('tilde');
  fs.writeFileSync(path.join(d, 'x'), '1');
  const a = await print('folder', { kind: 'folder', path: `~/${path.basename(d)}` });
  assert.ok(a.print);
  await assert.rejects(print('folder', { kind: 'folder', path: path.join(d, 'nope') }), /not there/);
});

await check('file-print-moves-on-change-not-on-touch', async () => {
  const d = dir('file');
  const f = path.join(d, 'notes.md');
  fs.writeFileSync(f, 'hello');
  const a = await print('file', { kind: 'file', path: f });
  touch(f);
  assert.equal((await print('file', { kind: 'file', path: f }, a)).print, a.print);
  fs.writeFileSync(f, 'hello there');
  const b = await print('file', { kind: 'file', path: f }, a);
  assert.notEqual(b.print, a.print);
  assert.match(b.summary, /notes\.md changed \(5 B to 11 B\)/);
  fs.rmSync(f);
  const c = await print('file', { kind: 'file', path: f }, b);
  assert.equal(c.print, 'missing');
  assert.match(c.summary, /was deleted/);
  fs.writeFileSync(f, 'back');
  assert.match((await print('file', { kind: 'file', path: f }, { ...c, print: 'missing' })).summary, /was created/);
});

const gitIn = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' }).toString().trim();

await check('git-print-moves-on-commit-not-on-touch', async () => {
  const d = dir('git');
  gitIn(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'a'), '1');
  gitIn(d, 'add', '.');
  gitIn(d, 'commit', '-q', '-m', 'first');
  const src0 = { kind: 'git', path: d, ref: 'main' };
  const a = await print('git', src0);
  touch(path.join(d, 'a'));
  fs.writeFileSync(path.join(d, 'untracked'), 'x');
  assert.equal((await print('git', src0, a)).print, a.print, 'an uncommitted file moved the ref');
  fs.writeFileSync(path.join(d, 'a'), '2');
  gitIn(d, 'commit', '-q', '-am', 'second change');
  const b = await print('git', src0, a);
  assert.notEqual(b.print, a.print);
  assert.match(b.summary, /New commits on main:\n[0-9a-f]+ second change/);
  await assert.rejects(print('git', { ...src0, ref: 'nope' }), /not a branch/);
});

// A page and a feed from a server on this machine: what it serves is `site`.
const site = { '/page': '', '/feed': '' };
const server = http.createServer((req, res) => {
  const body = site[req.url];
  if (body === undefined) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': 'text/html', 'x-served': String(Date.now()) });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const page = (price, ad) => `<!doctype html><html><head><title>Shop</title><style>.x{color:red}</style>
<script>var t = ${Date.now()};</script></head><body><div class="ad">${ad}</div>
<main id="main"><h1>Kettle</h1><p class="price">Price: ${price}</p><img src=a.png><br/></main><!-- ${ad} --></body></html>`;

await check('page-lines-leave-out-scripts-styles-comments', () => {
  const lines = pageLines(page('$10', 'Ad one'));
  assert.deepEqual(lines, ['Shop', 'Ad one', 'Kettle', 'Price: $10']);
  assert.deepEqual(pageLines(page('$10', 'Ad one'), '#main .price'), ['Price: $10']);
  assert.deepEqual(pageLines(page('$10', 'Ad one'), 'main h1'), ['Kettle']);
  assert.deepEqual(pageLines('<ul><li>a &amp; b<li>c</ul>', 'li'), ['a & b', 'c']);
});

await check('url-print-moves-on-change-not-on-same-content', async () => {
  site['/page'] = page('$10', 'Ad one');
  const whole = { kind: 'url', url: `${base}/page` };
  const picked = { kind: 'url', url: `${base}/page`, selector: '.price' };
  const a = await print('url', whole);
  const p = await print('url', picked);
  // Served again with new headers and a new script: the same page.
  site['/page'] = page('$10', 'Ad one');
  assert.equal((await print('url', whole, a)).print, a.print);
  // Outside the selector: the whole page moves, the selector does not.
  site['/page'] = page('$10', 'Ad two');
  assert.notEqual((await print('url', whole, a)).print, a.print);
  assert.equal((await print('url', picked, p)).print, p.print);
  site['/page'] = page('$12', 'Ad two');
  const q = await print('url', picked, p);
  assert.notEqual(q.print, p.print);
  assert.match(q.summary, /New on the page:\n- Price: \$12\n1 line went\./);
  await assert.rejects(print('url', { kind: 'url', url: `${base}/gone` }), /answered 404/);
  await assert.rejects(print('url', { kind: 'url', url: `${base}/page`, selector: '.nothing' }), /nothing on the page matches/);
});

const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>${items.map((i) => `<item><title><![CDATA[${i}]]></title><link>${base}/${i}</link><guid>${i}</guid></item>`).join('')}</channel></rss>`;
const atom = (items) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title>${items.map((i) => `<entry><id>urn:${i}</id><title>${i}</title><link href="${base}/${i}"/></entry>`).join('')}</feed>`;

await check('feed-print-moves-on-new-item-not-on-reorder', async () => {
  site['/feed'] = rss(['one', 'two']);
  const f = { kind: 'feed', url: `${base}/feed` };
  const a = await print('feed', f);
  site['/feed'] = rss(['two', 'one']);
  assert.equal((await print('feed', f, a)).print, a.print);
  site['/feed'] = rss(['three', 'one', 'two']);
  const b = await print('feed', f, a);
  assert.notEqual(b.print, a.print);
  assert.equal(b.summary, `1 new item:\n- three (${base}/three)`);
  assert.deepEqual(feedItems(atom(['x'])), [{ id: 'urn:x', title: 'x', link: `${base}/x` }]);
  site['/feed'] = '<html>not a feed</html>';
  await assert.rejects(print('feed', f), /not an RSS or Atom feed/);
});

// ------------------------------------------------------------ the rules

await check('problems-refuse-what-cannot-be-watched', () => {
  const ok = { teammate: 'tm_a', name: 'Inbox', prompt: 'Sort it.', source: { kind: 'folder', path: '/tmp/x' }, every: 5 };
  assert.deepEqual(W.problems(ok), []);
  assert.match(W.problems({ ...ok, source: { kind: 'folder', path: 'rel/x' } })[0], /full path/);
  assert.match(W.problems({ ...ok, every: 20000 })[0], /at least once a week/);
  assert.match(W.problems({ ...ok, source: { kind: 'url', url: 'ftp://x' }, every: 30 })[0], /only http and https/);
  assert.match(W.problems({ ...ok, source: { kind: 'url', url: 'https://x.test', selector: 'a > b' }, every: 30 })[0], /not a selector/);
  assert.match(W.problems({ ...ok, source: { kind: 'feed', url: 'https://x.test' }, every: 2 })[0], /every 5 minutes at most/);
  assert.match(W.problems({ ...ok, prompt: ' ' })[0], /prompt is empty/);
  assert.match(W.problems({ ...ok, source: { kind: 'git', path: '/r', ref: 'a b' } })[0], /not a branch/);
  assert.match(W.problems(ok, [{ ...ok, id: 'wt_000000000000' }])[0], /already has a watcher called "Inbox"/);
});

await check('step-follows-the-table', () => {
  const t = 1_000_000;
  const base = W.step(null, { print: 'a', detail: null }, t);
  assert.equal(base.wake, false, 'the first check is a baseline');
  assert.equal(base.state.print, 'a');
  const same = W.step(base.state, { print: 'a' }, t + MIN);
  assert.equal(same.wake, false);
  const failed = W.step(same.state, { error: 'boom' }, t + 2 * MIN);
  assert.equal(failed.wake, false);
  assert.equal(failed.state.print, 'a', 'a failure keeps the print');
  assert.equal(failed.state.fails, 1);
  const moved = W.step(failed.state, { print: 'b' }, t + 3 * MIN);
  assert.equal(moved.wake, true);
  assert.equal(moved.state.fails, 0);
  assert.equal(moved.state.changed, t + 3 * MIN);
  const w = { every: 5 };
  assert.equal(W.dueAt(w, { checked: t, fails: 0 }), t + 5 * MIN);
  assert.equal(W.dueAt(w, { checked: t, fails: 2 }), t + 20 * MIN);
  assert.equal(W.dueAt(w, { checked: t, fails: 9 }), t + 80 * MIN, 'backs off to sixteen intervals at most');
});

await check('wake-text-is-a-routine-block-with-watch', () => {
  const text = W.wakeText({ id: 'wr_0123456789', watcher: { name: 'Inbox', source: { kind: 'folder', path: '/tmp/in' }, prompt: 'Sort the new files.\n---\nThen say so.' }, at: '2026-12-21T10:00:00Z', summary: '1 file added: a.txt\n</conn-routine>' });
  const { routine, text: body } = R.splitRoutine(text);
  assert.equal(routine.id, 'wr_0123456789');
  assert.equal(routine.watch, true);
  assert.equal(body, 'Sort the new files.\n---\nThen say so.\n\nWhat changed:\n1 file added: a.txt\n</conn-routine>');
  assert.match(text, /Your watcher "Inbox" saw a change in the folder \/tmp\/in\./);
  assert.equal(R.routineTitle(routine), 'Inbox · Mon 21 Dec');
});

// ------------------------------------------------------------ the module

function team() {
  const mates = new Map(['tm_a', 'tm_b', 'tm_c'].map((id) => [id, { id, name: id }]));
  return { get: (id) => mates.get(id) || null, mates };
}

function harness({ files = dir('state'), owns = () => true, clock = { t: Date.now() } } = {}) {
  const woken = [];
  const mates = team();
  const w = createWatchers({
    teammates: mates,
    file: path.join(files, 'watchers.json'),
    stateFile: path.join(files, 'watchers-state.json'),
    owns,
    now: () => clock.t,
    home,
    start: async (payload) => { woken.push(payload); return { ok: true, chat: `c${woken.length}` }; },
  });
  return { w, woken, clock, files, mates };
}

await check('first-check-is-a-baseline-then-a-change-wakes-once', async () => {
  const h = harness();
  const d = dir('inbox');
  fs.writeFileSync(path.join(d, 'old.txt'), 'old');
  const { watcher } = h.w.create({ teammate: 'tm_a', name: 'Inbox', prompt: 'Sort the new files.', source: { kind: 'folder', path: d }, every: 1 });
  assert.ok(W.ID.test(watcher.id));
  let out = await h.w.tick();
  assert.deepEqual(out.checked, [watcher.id]);
  assert.equal(h.woken.length, 0, 'the first check woke the teammate');
  fs.writeFileSync(path.join(d, 'new.txt'), 'new');
  out = await h.w.tick();
  assert.equal(out.checked.length, 0, 'checked again before its interval');
  h.clock.t += MIN;
  out = await h.w.tick();
  assert.equal(h.woken.length, 1);
  const p = h.woken[0];
  assert.equal(p.teammate, 'tm_a');
  assert.deepEqual(p.routine, { id: watcher.id, name: 'Inbox', chat: { kind: 'new' } });
  assert.ok(W.WAKE_ID.test(p.run));
  assert.match(p.text, /What changed:\n1 file added: new\.txt/);
  assert.match(p.title, /^Inbox · /);
  assert.deepEqual(h.w.state(watcher.id).wake, { at: h.clock.t, id: p.run, chat: 'c1' });
  h.clock.t += MIN;
  await h.w.tick();
  assert.equal(h.woken.length, 1, 'no change, no second wake');
  const v = h.w.list({ teammate: 'tm_a' }).watchers[0];
  assert.equal(v.sentence, `the folder ~/${path.basename(d)}, every minute`);
  assert.equal(v.state.changed, h.clock.t - MIN);
});

await check('a-failing-source-records-the-error-and-backs-off', async () => {
  const h = harness();
  const d = dir('flaky');
  fs.writeFileSync(path.join(d, 'a'), '1');
  const { watcher } = h.w.create({ teammate: 'tm_a', name: 'Flaky', prompt: 'Look.', source: { kind: 'folder', path: d }, every: 1 });
  await h.w.tick();
  fs.renameSync(d, `${d}.away`);
  h.clock.t += MIN;
  let out = await h.w.tick();
  assert.deepEqual(out.failed, [watcher.id]);
  assert.match(h.w.state(watcher.id).error, /not there/);
  h.clock.t += MIN;
  out = await h.w.tick();
  assert.equal(out.checked.length, 0, 'one failure waits two intervals');
  h.clock.t += MIN;
  out = await h.w.tick();
  assert.deepEqual(out.failed, [watcher.id]);
  assert.equal(h.w.state(watcher.id).fails, 2);
  h.clock.t += 3 * MIN;
  out = await h.w.tick();
  assert.equal(out.checked.length, 0, 'two failures wait four intervals');
  fs.renameSync(`${d}.away`, d);
  h.clock.t += MIN;
  out = await h.w.tick();
  assert.deepEqual(out.checked, [watcher.id]);
  const s = h.w.state(watcher.id);
  assert.equal(s.error, '');
  assert.equal(s.fails, 0);
  assert.equal(h.woken.length, 0, 'back as it was is not a change');
  assert.equal(h.w.list().watchers[0].state.error, '');
});

await check('only-the-lock-holder-checks-on-the-timer', async () => {
  let held = false;
  const h = harness({ owns: () => held });
  const d = dir('lock');
  h.w.create({ teammate: 'tm_a', name: 'L', prompt: 'Look.', source: { kind: 'folder', path: d }, every: 1 });
  assert.equal((await h.w.tick()).checked.length, 0);
  held = true;
  assert.equal((await h.w.tick()).checked.length, 1);
});

await check('two-processes-do-not-wake-twice', async () => {
  const files = dir('two');
  const clock = { t: Date.now() };
  const a = harness({ files, clock });
  const d = dir('shared');
  fs.writeFileSync(path.join(d, 'a'), '1');
  const { watcher } = a.w.create({ teammate: 'tm_a', name: 'Shared', prompt: 'Look.', source: { kind: 'folder', path: d }, every: 1 });
  await a.w.tick();
  // A second window, started after the baseline.
  const b = harness({ files, clock });
  fs.writeFileSync(path.join(d, 'b'), '2');
  clock.t += MIN;
  await a.w.tick();
  assert.equal(a.woken.length, 1);
  // B never saw the change itself; its Check now reads A's state first.
  const res = await b.w.checkNow(watcher.id);
  assert.equal(res.ok, true);
  assert.equal(b.woken.length, 0, 'the second process woke the teammate again');
  assert.equal(readWatchers(path.join(files, 'watchers.json')).list.length, 1);
});

await check('edits-merge-by-id-and-a-new-source-is-a-new-baseline', async () => {
  const files = dir('merge');
  const clock = { t: Date.now() };
  const a = harness({ files, clock });
  const b = harness({ files, clock });
  const d1 = dir('m1');
  const d2 = dir('m2');
  const one = a.w.create({ teammate: 'tm_a', name: 'One', prompt: 'p', source: { kind: 'folder', path: d1 }, every: 1 }).watcher;
  const two = b.w.create({ teammate: 'tm_a', name: 'Two', prompt: 'p', source: { kind: 'folder', path: d1 }, every: 1 }).watcher;
  assert.deepEqual(a.w.list().watchers.map((w) => w.name).sort(), ['One', 'Two']);
  await a.w.tick();
  assert.ok(a.w.state(one.id).print);
  clock.t += 1;
  assert.match(b.w.update(one.id, { source: { kind: 'ftp', path: d2 } }).error, /not something Conn can watch/);
  const res = b.w.update(one.id, { source: { kind: 'folder', path: d2 } });
  assert.ok(!res.error, res.error);
  assert.equal(a.w.list().watchers.find((w) => w.id === one.id).state, null, 'a new source keeps the old baseline');
  b.w.update(two.id, { paused: true });
  clock.t += 1;
  b.w.remove(one.id);
  assert.deepEqual(a.w.list().watchers.map((w) => w.name), ['Two']);
  assert.equal(a.w.list().watchers[0].paused, true);
  // A stale copy written later cannot bring the deleted one back.
  a.w.update(two.id, { name: 'Two again' });
  assert.deepEqual(b.w.list().watchers.map((w) => w.name), ['Two again']);
});

await check('unpausing-starts-a-new-baseline', async () => {
  const h = harness();
  const d = dir('pause');
  const { watcher } = h.w.create({ teammate: 'tm_a', name: 'P', prompt: 'p', source: { kind: 'folder', path: d }, every: 1 });
  await h.w.tick();
  h.w.update(watcher.id, { paused: true });
  fs.writeFileSync(path.join(d, 'while-paused'), 'x');
  h.clock.t += 5 * MIN;
  assert.equal((await h.w.tick()).checked.length, 0, 'a paused watcher was checked');
  h.w.update(watcher.id, { paused: false });
  await h.w.tick();
  assert.equal(h.woken.length, 0, 'a change made while paused was reported');
});

await check('a-deleted-teammate-takes-its-watchers', async () => {
  const h = harness();
  h.w.create({ teammate: 'tm_a', name: 'X', prompt: 'p', source: { kind: 'folder', path: dir('x') }, every: 1 });
  assert.equal(h.w.removeTeammate('tm_a'), 1);
  assert.equal(h.w.list().watchers.length, 0);
  assert.match(h.w.create({ teammate: 'tm_gone', name: 'Y', prompt: 'p', source: { kind: 'folder', path: '/tmp' } }).error, /no longer on your team/);
});

await check('a-wake-for-a-teammate-that-left-records-why', async () => {
  const h = harness();
  const d = dir('left');
  const { watcher } = h.w.create({ teammate: 'tm_a', name: 'Left', prompt: 'p', source: { kind: 'folder', path: d }, every: 1 });
  await h.w.tick();
  h.mates.mates.clear();
  fs.writeFileSync(path.join(d, 'n'), '1');
  h.clock.t += MIN;
  await h.w.tick();
  assert.equal(h.woken.length, 0);
  assert.match(h.w.state(watcher.id).wake.error, /no longer on the team/);
});

await check('a-corrupt-file-is-set-aside', async () => {
  const files = dir('corrupt');
  fs.writeFileSync(path.join(files, 'watchers.json'), '{ nope');
  const h = harness({ files });
  h.w.create({ teammate: 'tm_a', name: 'C', prompt: 'p', source: { kind: 'folder', path: dir('c') }, every: 1 });
  assert.ok(fs.readdirSync(files).some((f) => f.startsWith('watchers.json.corrupt-')));
  assert.equal(readWatchers(path.join(files, 'watchers.json')).list.length, 1);
});

// ------------------------------------------------------------ timing

await check('one-pass-over-50-folder-watchers-under-200ms', async () => {
  const h = harness();
  for (let i = 0; i < 50; i += 1) {
    const d = dir(`perf${i}`);
    for (let j = 0; j < 5; j += 1) fs.writeFileSync(path.join(d, `f${j}.txt`), `${i}-${j}`);
    h.w.create({ teammate: ['tm_a', 'tm_b', 'tm_c'][i % 3], name: `W${i}`, prompt: 'p', source: { kind: 'folder', path: d }, every: 1 });
  }
  const pass = async () => {
    h.clock.t += MIN;
    const t0 = performance.now();
    const out = await h.w.tick();
    const ms = performance.now() - t0;
    assert.equal(out.checked.length, 50);
    return ms;
  };
  const first = await pass();
  const steady = [];
  for (let k = 0; k < 7; k += 1) steady.push(await pass());
  steady.sort((a, b) => a - b);
  const median = steady[3];
  console.log(`  baseline pass ${first.toFixed(1)} ms, steady passes median ${median.toFixed(1)} ms (min ${steady[0].toFixed(1)}, max ${steady[6].toFixed(1)})`);
  assert.ok(first < 200, `baseline pass took ${first.toFixed(1)} ms`);
  assert.ok(median < 200, `steady pass took ${median.toFixed(1)} ms`);
});

server.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  ${f}`).join('\n'));
  process.exit(1);
}
