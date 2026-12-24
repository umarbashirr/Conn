#!/usr/bin/env node
'use strict';
// Chromium's setuid sandbox helper has to be root-owned and mode 4755. On a
// fresh clone it is neither, and where the system also keeps user namespaces
// from it, Electron aborts instead of running unsandboxed. Check first, fall
// back with a loud warning, and tell the user how to fix it.
const { spawn, spawnSync } = require('child_process');
const path = require('path');

const electron = require('electron');
const helper = path.join(path.dirname(electron), 'chrome-sandbox');

const args = process.argv.slice(2);

if (process.platform === 'linux' && !sandboxUsable()) {
  process.stderr.write(
    `\nconn: running with --no-sandbox because ${helper} is not set up\n` +
    `     and this system does not let Conn make user namespaces.\n` +
    `     Web content in the preview pane will not be sandboxed.\n` +
    `     Fix it once with:  npm run enable-sandbox\n\n`,
  );
  args.push('--no-sandbox');
}

function sandboxUsable() {
  return spawnSync('/bin/sh', [path.join(__dirname, 'linux-sandbox-wrapper.sh'), '--sandbox-check', helper]).status === 0;
}

// `npm run dev` hands this script npm's own settings as npm_* variables, and
// everything the app starts would inherit them: every terminal, every agent.
// nvm refuses to load under npm_config_prefix, and an `npm install` the agent
// runs would take this repo's npm settings for its own. The installed app is
// never launched through npm, so dropping them here makes the two match.
// ELECTRON_RUN_AS_NODE makes this binary start as plain Node, where `app` does
// not exist, so a shell that set it cannot be allowed to hand it on.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k) && k !== 'INIT_CWD' && k !== 'ELECTRON_RUN_AS_NODE'),
);

const child = spawn(electron, [path.join(__dirname, '..'), ...args], { stdio: 'inherit', env });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
