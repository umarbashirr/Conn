/* A page that dies is written down and put back, and one that keeps dying is
   not reloaded for ever. An agent CLI that is gone before it is written to is
   no error of Conn's.
     node scripts/crash-log-check.mjs */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createCrashLog, RELOADS } = require('../src/main/crash-log.js');
const { AppServer } = require('../src/main/codex-rpc.js');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-crash-'));
console.log = ((log) => (line, ...rest) => { if (!String(line).startsWith('[conn]')) log(line, ...rest); })(console.log);
try {
  const file = path.join(dir, 'crashes.log');
  const log = createCrashLog({ file, version: '1.2.3', mask: (t) => t.replace('secret', '***'), metrics: () => [{ type: 'Browser', memory: { workingSetSize: 204800 } }] });
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  let loads = 0;
  let gaveUp = null;
  log.watchPage(wc, { load: () => { loads += 1; }, giveUp: (why) => { gaveUp = why; } });
  wc.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
  await sleep(350);
  assert.equal(loads, 0);
  assert.ok(!fs.existsSync(file));
  for (let i = 0; i < RELOADS; i++) wc.emit('render-process-gone', {}, { reason: 'oom', exitCode: 5 });
  await sleep(350);
  assert.equal(loads, RELOADS);
  assert.equal(gaveUp, null);
  wc.emit('render-process-gone', {}, { reason: 'oom', exitCode: 5 });
  await sleep(350);
  assert.equal(loads, RELOADS);
  assert.equal(gaveUp, 'oom');
  assert.match(fs.readFileSync(file, 'utf8'), /1\.2\.3 the window's page died: oom \(5\) \[Browser 200MB\]\n/);

  const app = new EventEmitter();
  const proc = new EventEmitter();
  log.watchApp(app, proc);
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 9 });
  proc.emit('uncaughtExceptionMonitor', new Error('a secret broke'));
  const said = fs.readFileSync(file, 'utf8');
  assert.match(said, /a GPU process died: crashed \(9\)/);
  assert.match(said, /uncaught exception: Error: a \*\*\* broke/);
  fs.writeFileSync(file, 'x'.repeat(300 * 1024));
  log.note('one more');
  assert.ok(fs.statSync(file).size < 140 * 1024, 'the log does not grow without end');

  if (process.platform !== 'win32') {
    const bin = path.join(dir, 'codex');
    fs.writeFileSync(bin, '#!/bin/sh\nexec 0<&-\nsleep 0.2\nexit 1\n', { mode: 0o755 });
    const uncaught = [];
    process.on('uncaughtException', (e) => uncaught.push(e.message));
    await assert.rejects(new AppServer({ bin, cwd: dir }).start({ clientInfo: { name: 'conn', version: '1' } }), /exited/);
    await sleep(100);
    assert.deepEqual(uncaught, [], 'writing to a codex that is gone reaches nobody but its chat');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('crash-log-check: all passed');
