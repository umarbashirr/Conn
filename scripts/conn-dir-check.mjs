/* ~/.conn is this person's alone: made that way by whatever writes there first,
   and put right at startup when an older version left it open. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform === 'win32') { console.log('SKIP: no modes on Windows'); process.exit(0); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-dir-check-'));
let n = 0;
// Runs `code` on a HOME of its own under the loosest umask, and says ~/.conn's mode after.
function modeAfter(code, before) {
  const home = path.join(scratch, `home${n += 1}`);
  fs.mkdirSync(home);
  if (before) { fs.mkdirSync(path.join(home, '.conn')); fs.writeFileSync(path.join(home, '.conn', 'settings.json'), '{}'); fs.chmodSync(path.join(home, '.conn'), before); }
  const run = spawnSync(process.execPath, ['-e', `process.umask(0); const src = (m) => require(${JSON.stringify(ROOT)} + '/' + m); ${code}`], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  if (before) assert.equal(fs.readFileSync(path.join(home, '.conn', 'settings.json'), 'utf8'), '{}');
  return (fs.statSync(path.join(home, '.conn')).mode & 0o777).toString(8);
}
try {
  const writers = {
    'the window list': "src('cli/state.js').write({ url: 'http://x', token: 't', pid: process.pid, cwds: ['/tmp'] })",
    'recent projects': "src('src/main/projects.js').remember('/tmp')",
    'MCP servers': "src('src/main/mcp-registry.js').add('db', { command: 'x' })",
  };
  for (const [what, code] of Object.entries(writers)) assert.equal(modeAfter(code), '700', what);
  console.log('PASS whatever makes ~/.conn makes it private');
  assert.equal(modeAfter("src('src/main/projects.js').keepPrivate()"), '700');
  assert.equal(modeAfter("src('src/main/projects.js').keepPrivate()", 0o775), '700');
  console.log('PASS one an older version left open is closed, with what is in it kept');
  const main = fs.readFileSync(path.join(ROOT, 'src', 'main', 'index.js'), 'utf8');
  assert.ok(main.indexOf('projects.keepPrivate()') > 0 && main.indexOf('projects.keepPrivate()') < main.indexOf('new Settings()'), 'the app does not do it before it reads its settings');
  console.log('PASS the app does it first thing');
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
