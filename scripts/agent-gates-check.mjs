/* Below Full bypass, Conn's cards are the only gate for Grok, Copilot and
   OpenCode, so the person's own allow-everything settings for them must not
   answer first. Each is started here against a stand-in that writes down what
   it was started with. What the real CLIs then do was tried by hand with a
   scripted model: Grok 1.0.116, Copilot 1.0.129, OpenCode 2.0.15. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-agent-gates-')));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.COPILOT_ALLOW_ALL = 'true';
const require = createRequire(import.meta.url);
const { AcpSession, permissionOf } = require('../src/main/providers/acp-session.js');

const stand = path.join(home, 'stand-in');
fs.writeFileSync(stand, `#!${process.execPath}\nrequire('fs').writeFileSync(process.env.DUMP, JSON.stringify({ argv: process.argv.slice(2), env: process.env }));\n`, { mode: 0o755 });
const specOf = (id) => ({ ...require(`../src/main/providers/${id}.js`).create({ cacheDir: home, settings: null }).spec, binary: () => stand });
let n = 0;
async function started(id, mode) {
  const dump = path.join(home, `dump-${++n}.json`);
  const s = new AcpSession({ spec: specOf(id), cwd: home, mode, env: { DUMP: dump } });
  s.on('error', () => {});
  await s.start().catch(() => {});
  return JSON.parse(fs.readFileSync(dump, 'utf8'));
}

for (const mode of ['plan', 'ask', 'auto']) {
  const { argv } = await started('grok', mode);
  const dir = argv[argv.indexOf('--plugin-dir') + 1];
  assert.deepEqual(argv, ['--permission-mode', 'default', 'agent', '--no-leader', '--plugin-dir', dir, 'stdio'], `Grok in ${mode}`);
  const [{ hooks: [hook], matcher }] = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse;
  assert.equal(matcher, undefined, 'the hook is for every tool');
  assert.equal(hook.failClosed, true, 'and one that breaks refuses');
  if (process.platform !== 'win32') assert.equal(JSON.parse(execFileSync('sh', ['-c', hook.command], { encoding: 'utf8' })).decision, 'ask');

  const copilot = await started('copilot', mode);
  assert.equal(copilot.env.COPILOT_ALLOW_ALL, 'false', `Copilot in ${mode}`);
  assert.ok(copilot.argv.includes('--disallow-temp-dir'));

  const { permission } = JSON.parse((await started('opencode', mode)).env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual([permission.bash, permission.edit, permission.external_directory], ['ask', 'ask', 'ask'], `OpenCode in ${mode}`);
}
fs.writeFileSync(path.join(home, '.conn', 'grok-gate', 'hooks', 'hooks.json'), '{}');
await started('grok', 'ask');
assert.match(fs.readFileSync(path.join(home, '.conn', 'grok-gate', 'hooks', 'hooks.json'), 'utf8'), /ask/, 'an edited gate is put back');
const old = path.join(home, 'old');
fs.writeFileSync(old, '#!/bin/sh\nexit 2\n', { mode: 0o755 });
const session = new AcpSession({ spec: { ...specOf('grok'), binary: () => old }, cwd: home, mode: 'ask' });
session.on('error', () => {});
await assert.rejects(session.start(), /too old/, 'a Grok that does not know the options is not started without them');
assert.deepEqual((await started('grok', 'bypass')).argv, ['agent', 'stdio'], 'Full bypass asks nothing');
assert.equal((await started('copilot', 'bypass')).env.COPILOT_ALLOW_ALL, 'true');

// What a gated Grok sends, as Grok 1.0.116 sent it.
const HOOK = " — hook 'plugin/conn-gate/hooks:pre_tool_use[0].hooks[0]' asks: Conn decides";
const { heard } = specOf('grok');
const asked = (mode, name, kind, title, rawInput, reach) => {
  const { tool, answer } = permissionOf(mode, heard({ toolCallId: 'c', kind, title: title + HOOK, rawInput, _meta: { 'x.ai/tool': { name, kind } } }), new Map(), () => reach || {});
  return [tool, answer];
};
assert.deepEqual(asked('ask', 'run_terminal_command', 'execute', 'Execute `touch x`', { variant: 'Bash', command: 'touch x' }), ['Bash', 'card']);
assert.deepEqual(asked('plan', 'run_terminal_command', 'execute', 'Execute `touch x`', { variant: 'Bash', command: 'touch x' }), ['Bash', 'deny']);
assert.deepEqual(asked('auto', 'run_terminal_command', 'execute', 'Execute `rm -rf x`', { variant: 'Bash', command: 'rm -rf x' }), ['Bash', 'card']);
assert.deepEqual(asked('ask', 'list_dir', 'other', 'List `src`', { target_directory: 'src' }), ['Read', 'allow'], 'looking in the folder needs no card');
assert.deepEqual(asked('ask', 'list_dir', 'other', 'List `/etc`', { target_directory: '/etc' }, { outside: '/etc' }), ['Read', 'card'], 'and out of it does');
assert.deepEqual(asked('plan', 'search_tool', 'other', 'Search tools: "x"', { query: 'x' })[1], 'allow');
assert.deepEqual(asked('ask', 'use_tool', 'other', 'conn__browser_tabs', { tool_name: 'conn__browser_tabs', tool_input: {} }), ['browser_tabs', 'allow'], 'Conn\'s own tools are known as its own');
assert.equal(asked('ask', 'use_tool', 'other', 'other__drop', { tool_name: 'other__drop', tool_input: {} })[1], 'card');
assert.deepEqual(asked('ask', 'run_terminal_command', 'execute', 'conn__browser_tabs', { command: 'x', tool_name: 'conn__browser_tabs' }), ['Bash', 'card'], 'a command cannot pass for one');
assert.equal(asked('ask', 'spawn_subagent', 'other', 'search_tool', { prompt: 'x' })[1], 'card');

fs.rmSync(home, { recursive: true, force: true });
console.log('agent-gates-check: all passed');
process.exit(0);
