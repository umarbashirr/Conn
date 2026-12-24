/* An update is installed only when it is the file GitHub lists: what a planted
   or changed file meets in the app's updater, and that the right one still
   goes through. pkexec, apt-get and GitHub are stand-ins, and HOME is thrown
   away. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-update-check-'));
const at = (...p) => path.join(scratch, ...p);
for (const d of ['home', 'downloads', 'userData', 'bin']) fs.mkdirSync(at(d));
os.homedir = () => at('home');
const pass = (name) => console.log(`PASS ${name}`);

const NAME = 'conn-9.9.9-amd64.deb';
const GOOD = Buffer.from('the released package'.padEnd(64, '.'));
const PLANTED = Buffer.from('not the released one'.padEnd(64, '.'));
const digest = `sha256:${crypto.createHash('sha256').update(GOOD).digest('hex')}`;
const github = { digest, body: GOOD, name: NAME };

https.get = (url, _opts, cb) => {
  const api = String(url).startsWith('https://api.github.com/');
  const body = api ? JSON.stringify({ tag_name: 'v9.9.9', assets: [{ name: github.name, size: GOOD.length, digest: github.digest, browser_download_url: `https://files.test/${github.name}` }] }) : github.body;
  const res = Readable.from([Buffer.from(body)]);
  res.statusCode = 200;
  res.headers = {};
  queueMicrotask(() => cb(res));
  const req = new EventEmitter();
  req.setTimeout = () => req;
  req.destroy = () => {};
  return req;
};

// What pkexec was given is run here without root, with a stand-in apt-get that
// keeps what it was asked to install. `whilePrompting` is what someone else
// does while the password prompt is up.
fs.writeFileSync(at('bin', 'apt-get'), `#!/bin/sh\nfor f; do :; done\ncp "$f" '${at('installed')}'\n`, { mode: 0o755 });
// And a stand-in sha256sum that says who may read the copy while it is checked.
fs.writeFileSync(at('bin', 'sha256sum'), `#!/bin/sh\nf=$(cat)\nstat -c %a "$(dirname "\${f#*  }")" "\${f#*  }" > '${at('modes')}'\necho "$f" | /usr/bin/sha256sum "$@"\n`, { mode: 0o755 });
let whilePrompting = () => {};
const ran = [];
const execFile = cp.execFile;
cp.execFile = (cmd, args, opts, cb) => {
  const done = typeof opts === 'function' ? opts : cb;
  if (path.basename(cmd) === 'dpkg-query') return done(null, '9.9.9', '');
  assert.equal(path.basename(cmd), 'pkexec', `ran ${cmd}`);
  ran.push([cmd, ...args]);
  whilePrompting();
  const argv = args.map((a) => a.replaceAll('/usr/bin/apt-get', at('bin', 'apt-get')).replace('PATH=/usr/sbin', `PATH=${at('bin')}:/usr/sbin`));
  if (argv[0] === 'apt-get') argv[0] = at('bin', 'apt-get');
  return execFile(argv[0], argv.slice(1), {}, done);
};

const shown = [];
const electron = {
  app: { isPackaged: true, getVersion: () => '0.0.1', getPath: (k) => at(k) },
  shell: { openPath: (f) => shown.push(f), showItemInFolder: (f) => shown.push(f) },
};
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? electron : load.call(this, name, ...rest); };
const accessSync = fs.accessSync;
fs.accessSync = (p, ...rest) => (path.basename(String(p)) === 'pkexec' ? undefined : accessSync(p, ...rest));
delete process.env.APPIMAGE;
const { Updates } = require(path.join(ROOT, 'src/main/updates.js'));

const fresh = () => {
  fs.rmSync(at('installed'), { force: true });
  Object.assign(github, { digest, body: GOOD, name: NAME });
  whilePrompting = () => {};
  ran.length = 0;
  shown.length = 0;
  const u = new Updates();
  u.cache = { app: { asset: { name: NAME, size: GOOD.length, url: `https://files.test/${NAME}` } } };
  return u;
};
const fetched = (u) => u.download(() => {}).catch((e) => ({ error: e.message }));
const installed = () => { try { return fs.readFileSync(at('installed')); } catch { return null; } };

try {
  fs.writeFileSync(at('downloads', NAME), PLANTED);
  let u = fresh();
  let file = await fetched(u);
  assert.ok(file.path, file.error);
  assert.deepEqual(fs.readFileSync(file.path), GOOD, 'a file planted in Downloads was taken for the update');
  assert.equal(fs.statSync(path.dirname(file.path)).mode & 0o777, 0o700, 'the folder is open to others');
  pass('a planted file in Downloads is not picked up');

  let res = await u.install(at('downloads', NAME));
  assert.deepEqual(installed(), GOOD, JSON.stringify(res));
  assert.equal(res.action, 'installed');
  for (const [cmd, first] of ran) assert.ok(path.isAbsolute(cmd) && path.isAbsolute(first), `${cmd} ${first} is found on PATH`);
  pass('the real one installs, whatever path the window sends');

  u = fresh();
  assert.equal((await fetched(u)).reused, true);
  pass('and is not downloaded twice');

  u = fresh();
  file = await fetched(u);
  fs.writeFileSync(file.path, PLANTED);
  res = await u.install();
  assert.ok(res.error && !ran.length && !installed(), JSON.stringify(res));
  pass('changed after the download: refused before the password prompt');

  u = fresh();
  file = await fetched(u);
  whilePrompting = () => fs.writeFileSync(file.path, PLANTED);
  res = await u.install();
  assert.match(res.error || '', /not the file GitHub lists/);
  assert.equal(installed(), null);
  pass('changed while the password prompt is up: refused on the other side');

  u = fresh();
  file = await fetched(u);
  fs.writeFileSync(at('shadow'), 'only root reads this', { mode: 0o600 });
  whilePrompting = () => { fs.rmSync(file.path); fs.symlinkSync(at('shadow'), file.path); };
  res = await u.install();
  assert.match(res.error || '', /not the file GitHub lists/);
  assert.deepEqual(fs.readFileSync(at('modes'), 'utf8').trim().split('\n'), ['700', '600'], 'others can read what root copied before it is checked');
  pass('swapped for a link to a file of root\'s: refused, and nobody else could read it');

  u = fresh();
  github.body = PLANTED;
  assert.match((await fetched(u)).error || '', /not the file GitHub lists/);
  assert.ok((await u.install()).error && !ran.length);
  pass('a download with other bytes is refused');

  u = fresh();
  github.digest = null;
  assert.match((await fetched(u)).error || '', /no checksum/);
  pass('a release with no checksum is refused');

  process.env.APPIMAGE = at('Conn.AppImage');
  u = fresh();
  github.name = 'conn-9.9.9-x86_64.AppImage';
  await fetched(u);
  await u.install();
  assert.deepEqual(shown, [at('downloads', github.name)]);
  assert.deepEqual(fs.readFileSync(shown[0]), GOOD);
  assert.ok(fs.statSync(shown[0]).mode & 0o100);
  await fetched(u);
  fs.renameSync(at('downloads'), at('gone'));
  assert.match((await u.install()).error || '', /Downloads/);
  pass('an AppImage is put in Downloads, ready to run, or it says why not');
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
