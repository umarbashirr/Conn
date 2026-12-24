/* Chromium's sandbox is off only where it cannot be on: the packaged app, a
   source checkout and `conn .` are each started on three kinds of system, with
   a stand-in for the app that says how it was started. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') { console.log('SKIP: Linux only'); process.exit(0); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const afterPack = createRequire(import.meta.url)(path.join(ROOT, 'scripts', 'after-pack-linux-sandbox.js'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-sandbox-check-'));
const at = (...p) => path.join(scratch, ...p);
const pass = (name) => console.log(`PASS ${name}`);
const script = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };

// AppArmor's switch is answered by a stand-in cat, root's ownership by a
// stand-in stat, and whether namespaces work by a stand-in unshare.
const SYSTEMS = {
  open: { unshare: 0, apparmor: 0 },
  closed: { unshare: 1, apparmor: 0 },
  apparmor: { unshare: 0, apparmor: 1 },
};
for (const [name, s] of Object.entries(SYSTEMS)) {
  script(at(name, 'unshare'), `exit ${s.unshare}`);
  script(at(name, 'cat'), `case $1 in */apparmor_restrict_unprivileged_userns) echo ${s.apparmor} ;; *) exec /bin/cat "$@" ;; esac`);
}
script(at('root', 'stat'), 'echo 0');
const on = (...dirs) => ({ ...process.env, HOME: at('home'), PATH: [...dirs.map((d) => at(d)), process.env.PATH].join(':') });
const env = (e) => { const out = { ...e }; for (const k of ['ELECTRON_RUN_AS_NODE', 'APPIMAGE', 'CONN_APP', 'CONN_BRIDGE_URL', 'CONN_TOKEN']) delete out[k]; return out; };

const EXPECT = { open: false, closed: true, apparmor: true };
const same = (what, started) => {
  for (const [system, off] of Object.entries(EXPECT)) {
    const args = started(system);
    assert.equal(args.includes('--no-sandbox'), off, `${what} on a ${system} system: ${JSON.stringify(args)}`);
  }
  pass(`${what}: off only where neither way works`);
};

try {
  fs.mkdirSync(at('home'));
  const app = at('app');
  script(path.join(app, 'conn'), `echo "$@" > '${at('args')}'`);
  script(path.join(app, 'chrome-sandbox'), '');
  await afterPack({ electronPlatformName: 'linux', appOutDir: app, packager: { executableName: 'conn', getResourcesDir: () => app } });
  const packaged = (system, ...extra) => {
    fs.rmSync(at('args'), { force: true });
    const run = spawnSync(path.join(app, 'conn'), ['%U'], { env: env(on(...extra, system)), encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return fs.readFileSync(at('args'), 'utf8').trim().split(' ');
  };
  same('the installed app', packaged);

  fs.chmodSync(path.join(app, 'chrome-sandbox'), 0o4755);
  assert.deepEqual(packaged('closed', 'root'), ['%U']);
  assert.ok(packaged('closed').includes('--no-sandbox'), 'a setuid helper that is not root\'s was trusted');
  pass('the installed app: on wherever root set the helper up');
  fs.chmodSync(path.join(app, 'chrome-sandbox'), 0o755);

  // launch.js finds its Electron with require, so it gets a checkout of its own.
  const repo = at('repo');
  const electron = path.join(repo, 'node_modules', 'electron');
  script(path.join(electron, 'dist', 'electron'), `echo "$@" > '${at('args')}'`);
  script(path.join(electron, 'dist', 'chrome-sandbox'), '');
  fs.writeFileSync(path.join(electron, 'index.js'), `module.exports = ${JSON.stringify(path.join(electron, 'dist', 'electron'))};`);
  fs.mkdirSync(path.join(repo, 'scripts'));
  for (const f of ['launch.js', 'linux-sandbox-wrapper.sh']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(repo, 'scripts', f));
  same('a source checkout', (system) => {
    fs.rmSync(at('args'), { force: true });
    const run = spawnSync(process.execPath, [path.join(repo, 'scripts', 'launch.js')], { env: env(on(system)), encoding: 'utf8' });
    assert.equal(/--no-sandbox/.test(run.stderr), EXPECT[system], `what it says on a ${system} system: ${run.stderr}`);
    return fs.readFileSync(at('args'), 'utf8').trim().split(' ');
  });

  fs.mkdirSync(at('project'));
  const opened = (bin) => (system) => {
    fs.rmSync(at('args'), { force: true });
    const run = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'conn.js'), at('project')], { env: { ...env(on(system)), CONN_APP: bin }, encoding: 'utf8' });
    assert.match(run.stdout, /^opening /, run.stderr);
    for (let i = 0; i < 200 && !fs.existsSync(at('args')); i += 1) spawnSync('sleep', ['0.02']);
    spawnSync('sleep', ['0.05']);
    return fs.readFileSync(at('args'), 'utf8').trim().split(' ');
  };
  same('`conn .` on the installed app', opened(path.join(app, 'conn')));
  same('`conn .` on a bare Electron', opened(path.join(electron, 'dist', 'electron')));
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
