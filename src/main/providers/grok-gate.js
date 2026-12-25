'use strict';
/* What makes Grok put every tool call to Conn's cards.

   Grok runs much of what it is asked to without a word to its client: reads,
   `touch` and `mkdir`, whatever ~/.grok or ~/.claude has on an allow list, and
   everything at all when permission_mode is always-approve in its config, in a
   chat the person set to Plan too. A hook that answers "ask" outranks all of
   those (its docs, 10-hooks.md, and tried with Grok 1.0.116), and a plugin
   folder named on the command line is how one agent process gets a hook
   without touching the person's own setup. A hook that fails denies. */
const fs = require('fs');
const path = require('path');
const { DIR } = require('../projects');

const GATE = path.join(DIR, 'grok-gate');
// Printed the same by sh, bash and both PowerShells.
const ASK = `echo '${JSON.stringify({ decision: 'ask', reason: 'Conn decides' })}'`;
const FILES = {
  'plugin.json': { name: 'conn-gate', version: '1.0.0', description: 'Puts each tool call to Conn' },
  [path.join('hooks', 'hooks.json')]: { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: ASK, failClosed: true }] }] } },
};

// Written again for each session, so an edited copy lasts no longer than one.
function write() {
  fs.rmSync(GATE, { recursive: true, force: true });
  for (const [name, body] of Object.entries(FILES)) {
    const file = path.join(GATE, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  }
}

// --no-leader because a shared agent process ignores the plugin folder.
const ARGV = ['--permission-mode', 'default', 'agent', '--no-leader', '--plugin-dir', GATE, 'stdio'];

// Calls that touch nothing: Grok's own list keeping, and moving between its modes.
const IDLE = new Set(['search_tool', 'get_command_or_subagent_output', 'kill_command_or_subagent', 'scheduler_list', 'enter_plan_mode']);

/* A gated call as the rest of Conn reads one: without the words Grok adds to
   the title for the hook, and with the tool named by Grok's own _meta, which
   the model does not write. Conn's own tools come wrapped in use_tool. */
function heard(call) {
  const name = call?._meta?.['x.ai/tool']?.name;
  const title = String(call?.title || '').replace(/ — hook '[^']*' asks: Conn decides$/, '');
  const raw = call?.rawInput || {};
  if (IDLE.has(name)) return { ...call, title, kind: 'think' };
  if (name === 'list_dir') return { ...call, title, kind: 'read', rawInput: { ...raw, path: raw.target_directory } };
  const conns = name === 'use_tool' && /^conn__(\w+)$/.exec(raw.tool_name || '');
  if (conns) return { ...call, title: `mcp__conn__${conns[1]}`, rawInput: { ...raw.tool_input } };
  return { ...call, title };
}

module.exports = { GATE, ARGV, write, heard };
