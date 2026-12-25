'use strict';
/* The Marketplace and the skills and MCP panels ask whichever session is live
   these questions, whatever agent it runs. A field of the same name on the
   session hid `commands` on every agent but Claude, so connecting an app from
   such a chat ended in "agent.commands is not a function". */
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { CodexSession } = require(path.join(ROOT, 'src/main/codex.js'));
const { AcpSession } = require(path.join(ROOT, 'src/main/providers/acp-session.js'));

const ASKED = ['models', 'commands', 'mcpStatus', 'toggleMcp', 'reconnectMcp', 'addMcpServer'];
const spec = { id: 'stub', cli: 'stub', binary: () => null };
let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failed += 1;
};

(async () => {
  const codex = new CodexSession({ cwd: ROOT });
  const acp = new AcpSession({ spec, cwd: ROOT });
  for (const [name, session] of [['codex', codex], ['an ACP agent', acp]]) {
    const hidden = ASKED.filter((q) => typeof session[q] !== 'function');
    check(`${name} answers every panel question`, !hidden.length, `not a function: ${hidden.join(', ')}`);
  }
  // The list a running ACP agent sends of its slash commands.
  acp.slashNames = ['compact'];
  check('an ACP agent that lists /compact can compact', acp.canCompact, 'canCompact is false');
  check('and still answers with its commands', Array.isArray(await acp.commands?.()), 'no list');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
