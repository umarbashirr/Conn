'use strict';
/* For a CLI that takes Conn's MCP servers on its command line and nowhere
   else. Every account on the computer can read a command line, and the servers
   carry the bridge's token and the person's own passwords, so the line names a
   file only this person can read. It goes when the session does. */
const fs = require('fs');
const path = require('path');
const { DIR } = require('./projects');

const ROOT = path.join(DIR, 'handover');
let mine = null;
let seq = 0;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function folder() {
  if (mine && fs.existsSync(mine)) return mine;
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  // What a Conn that was killed left behind.
  for (const name of fs.readdirSync(ROOT)) {
    if (!alive(Number(name.split('-')[0]))) fs.rmSync(path.join(ROOT, name), { recursive: true, force: true });
  }
  mine = fs.mkdtempSync(path.join(ROOT, `${process.pid}-`));
  return mine;
}
process.on('exit', () => { if (mine) fs.rmSync(mine, { recursive: true, force: true }); });

// { file, done() } for `value` written as JSON.
function handOver(value) {
  const file = path.join(folder(), `${seq += 1}.json`);
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  return { file, done: () => fs.rmSync(file, { force: true }) };
}

module.exports = { handOver };
