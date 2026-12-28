/* `conn` typed in Conn's terminal on Windows: one PATH in the terminal's
   environment, and a file in bin/ that Windows can run.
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

// bin/ comes first on that PATH. PowerShell takes the first folder with any
// `conn` in it, and in that folder a .cmd before the name with no ending.
const cmd = fs.readFileSync(path.join(ROOT, 'bin/conn.cmd'), 'utf8');
const bin = 'C:\\conn\\resources\\app.asar.unpacked\\bin\\';
const runs = [...cmd.matchAll(/"%~dp0([^"]+)"/g)].map((m) => path.win32.join(bin, m[1]));
assert.deepEqual(runs, ['C:\\conn\\conn.exe', 'C:\\conn\\resources\\app.asar.unpacked\\cli\\conn.js']);
console.log('ok conn in the Windows terminal');
