/* `conn` typed in Conn's terminal on Windows: one PATH in the terminal's
   environment, and the folder that holds a `conn` Windows can run.
     node scripts/windows-terminal-check.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pty = require('node-pty');
let given;
pty.spawn = (_shell, _args, opts) => { given = opts.env; return { onData() {}, onExit() {} }; };
const { Terminal } = require('../src/main/terminal.js');
const { binDir } = require('../cli/packaged-path.js');

const real = process.platform;
const as = (platform) => Object.defineProperty(process, 'platform', { value: platform });
const paths = () => Object.entries(given).filter(([name]) => /^path$/i.test(name));
const had = process.env.Path;
process.env.Path = 'the one Windows gave';
try {
  as('win32');
  new Terminal({ id: 't', shell: 'pwsh.exe', env: { PATH: 'the one with conn', CONN_CWD: 'x' } });
  assert.deepEqual(paths(), [['PATH', 'the one with conn']], 'one PATH, and it is ours');
  assert.equal(given.CONN_CWD, 'x');
  assert.equal(given.TERM, 'xterm-256color');

  as('linux');
  new Terminal({ id: 't', shell: '/bin/sh', env: { PATH: 'ours' } });
  assert.equal(given.Path, 'the one Windows gave', 'elsewhere the two are different variables');
  assert.equal(given.PATH, 'ours');
} finally {
  as(real);
  if (had === undefined) delete process.env.Path; else process.env.Path = had;
}

// The folder put first on that PATH is the one the installer fills, and what is
// in it finds the app and its command-line client from there.
const { build } = require('../package.json');
const root = path.join(path.sep, 'conn', 'resources', 'app.asar');
const bin = binDir(root, 'win32');
assert.equal(bin, path.join(path.sep, 'conn', 'bin'));
assert.ok(build.win.extraFiles.some((f) => f.to === 'bin/conn.cmd'));
const cmd = fs.readFileSync(path.join(ROOT, 'build/conn.cmd'), 'utf8');
const runs = [...cmd.matchAll(/"%~dp0([^"]+)"/g)].map((m) => path.win32.join('C:\\conn\\bin\\', m[1]));
assert.deepEqual(runs, ['C:\\conn\\conn.exe', 'C:\\conn\\resources\\app.asar.unpacked\\cli\\conn.js']);
// The Store copy's bin/ must hold no `conn`, which would hide its conn.exe.
const store = require('../setup/store/builder.config.js');
assert.deepEqual(store.win.extraFiles.map((f) => f.to), ['bin/conn-cli.exe']);
assert.equal(binDir(root, 'linux'), path.join(path.sep, 'conn', 'resources', 'app.asar.unpacked', 'bin'));
console.log('ok conn in the Windows terminal');
