'use strict';
const { TOOLS } = require('./tools');
const { READS } = require('./pane-lease');
const { BRIDGE_TOOL } = require('../shared/browser-tools');
const { threadTool } = require('../shared/thread-tool');
const { teamTool } = require('../shared/team-message');
const { routineTool, LIST: LIST_ROUTINES } = require('../shared/routine-tool');
const { memoryTool } = require('../shared/memory-tool');
const { skillTool, SAVE: SAVE_SKILL } = require('../shared/skill-tool');
const { gmailTool } = require('../shared/gmail-tool');
const { githubTool } = require('../shared/github-tool');
const { vaultTool } = require('../shared/vault-tool');
const { recallTool } = require('../shared/recall-tool');
const { actionTool } = require('../shared/action-tool');
const { workTool, STATUS: WORK_STATUS } = require('../shared/work-tool');
const { hireTool, editReads, EDIT: EDIT_TEAMMATE } = require('../shared/hire-tool');
const { riskOf } = require('./command-risk');

// Matches bare browser_* names and mcp__(preview|conn)__browser_* only.
const CONN_BROWSER_MCP = /^(?:mcp__(?:preview|conn)__)?(browser_\w+)$/;

function browserTool(tool) {
  if (Object.hasOwn(TOOLS, tool)) return tool;
  const m = CONN_BROWSER_MCP.exec(tool);
  return (m && BRIDGE_TOOL.get(m[1])) || null;
}

// The four modes the composer offers. Plan, Ask, Auto, and Full bypass mean the
// same thing for every provider: decide() below is
// the gate, and each CLI is only told the closest mode it already has. The ACP
// agents keep that in a `modes` table on their spec in providers/. The
// renderer keeps these ids and the labels in ui/components/composer.jsx.
//
// Debug, Accept edits, and Ask confirmation always used to be separate. They
// could not be honored the same way by every CLI, so a saved copy of one of
// them is read as the mode below that still matches it.

// What each mode asks the SDK for. Anything not listed here is not a mode.
const SDK_MODE = {
  plan: 'plan',                    // the SDK stops every write itself
  ask: 'default',
  // Not acceptEdits: with it the CLI also runs rm, mv, cp and sed in the
  // project by itself, a forced rm included, and never asks here.
  auto: 'default',
  bypass: 'bypassPermissions',
};

/* The same four modes, said in codex's vocabulary. It splits the question in
   two where the SDK asks it once: `sandbox` is what a command may touch, and
   `approvalPolicy` is whether anyone gets asked first.

   Every mode but bypass asks on-request, because the answering happens here.
   decide() below is what waves a call through, exactly as it does for claude,
   and it cannot judge a command codex never mentioned. */
const CODEX_MODE = {
  plan: { sandbox: 'read-only', approvalPolicy: 'on-request' },
  ask: { sandbox: 'workspace-write', approvalPolicy: 'on-request' },
  auto: { sandbox: 'workspace-write', approvalPolicy: 'on-request' },
  bypass: { sandbox: 'danger-full-access', approvalPolicy: 'never' },
};

const isMode = (m) => Object.hasOwn(SDK_MODE, m);
const MODES = Object.keys(SDK_MODE);
const DEFAULT_MODE = 'ask';

// An agent's table says what every mode means for that agent and names nothing
// that is not a mode, or the agent refuses to load.
function everyMode(agent, table) {
  const missing = MODES.filter((m) => !Object.hasOwn(table, m));
  const extra = Object.keys(table).filter((m) => !isMode(m));
  if (missing.length || extra.length) {
    throw new Error(`${agent} modes: missing [${missing}], unknown [${extra}]`);
  }
  return Object.freeze(table);
}

// Old picker values, folded into the four that every agent can keep.
const RETIRED = {
  debug: 'ask',
  acceptEdits: 'auto',
  always: 'ask',
};

function normalizeMode(m) {
  if (isMode(m)) return m;
  if (Object.hasOwn(RETIRED, m)) return RETIRED[m];
  return DEFAULT_MODE;
}

// Tools that only read. Every mode lets these through, but Plan and Ask show a
// card for a file outside the chat's folders and for a website new to the chat.
const READ_ONLY = new Set(['Read', 'Glob', 'Grep', 'NotebookRead', 'TodoWrite', 'WebFetch', 'WebSearch']);

// File writes. Auto runs these in the chat's folders and shows a card for any
// other. Plan refuses them. Ask waits for a card.
const WRITES = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);

const ALLOW = { action: 'allow' };
const ask = (reason) => ({ action: 'ask', reason });
const deny = (reason) => ({ action: 'deny', reason });

/**
 * Whether a tool call runs, waits for a card, or is refused.
 * The same answer for every agent. Claude's SDK still swallows some of these
 * before they arrive (plan refuses a write, bypass never asks), so the callers
 * that do not have that layer, Codex and the ACP CLIs, rely on this entirely.
 *
 * `reach` is what the caller found out about the call before asking (reach.js):
 * `outside`, the file outside the chat's folders it would touch; `host`, the
 * website it would fetch from for the first time in this chat; `unattended`,
 * that a routine started this and nobody is there to answer; and
 * `leavesSandbox`, that Codex wants to run it outside its own sandbox.
 */
function decide(mode, tool, input, reach = {}) {
  // The agent asking the human something is the one call no mode may answer on
  // their behalf. Full bypass is the exception the SDK makes for us: it never
  // calls canUseTool at all, so the question resolves unanswered.
  if (tool === 'AskUserQuestion') return ask();

  const browser = browserTool(tool);
  const looking = browser && READS.has(browser);
  // Auto's shell can read and fetch anything, so a card here would only be for
  // show. In Plan and Ask these are the only way out, for a secret or its thief.
  if (READ_ONLY.has(tool) && (mode === 'plan' || mode === 'ask')) {
    if (reach.outside && reach.unattended) return deny(`nobody is watching this run, so it reads only its own folders, not ${reach.outside}`);
    if (reach.outside) return ask(`reads outside this chat's folders: ${reach.outside}`);
    if (reach.host && !reach.unattended) return ask(`new website for this chat: ${reach.host}`);
  }
  if (looking || READ_ONLY.has(tool)) return ALLOW;
  // Reading this chat's own earlier items changes nothing, plan mode included.
  if (threadTool(tool)) return ALLOW;
  // A batch does nothing of its own. Each of its steps is put to this same
  // question as it comes up, so asking about the batch as well would only
  // ask twice, and in plan mode would refuse the steps that only look.
  if (browser === 'batch') return ALLOW;
  // A message to a teammate hands work on rather than doing any here, so it
  // asks nobody in Ask (the owner's decision): whatever the receiver does is
  // put to the receiver's own mode and cards, and team-messages.js shows a
  // card of its own when that mode is freer. Plan hands out nothing.
  if (teamTool(tool)) return mode === 'plan' ? deny('plan mode does not hand out work') : ALLOW;
  // Routines (teammates phase 4). Listing them changes nothing. Setting one up
  // or changing it makes something that runs later with nobody watching, so
  // Ask shows a card, Auto and Full bypass let it through, and Plan refuses.
  const routine = routineTool(tool);
  if (routine === LIST_ROUTINES) return ALLOW;
  if (routine) {
    if (mode === 'plan') return deny('plan mode does not set up routines');
    return mode === 'ask' ? ask() : ALLOW;
  }

  // create_teammate grows the person's team with an agent that can then
  // act, so it is judged like setting up a routine: Ask shows a card, Auto
  // and Full bypass let it through, Plan refuses. edit_teammate is judged the
  // same, except that naming only the teammate reads how it is set up.
  const hire = hireTool(tool);
  if (hire) {
    if (hire === EDIT_TEAMMATE && editReads(input)) return ALLOW;
    if (mode === 'plan') return deny('plan mode does not add or change teammates');
    return mode === 'ask' ? ask() : ALLOW;
  }

  // Memory (teammates phase 5). The notes are Conn's own, not the project's,
  // and every save is shown with Undo, so they go in every mode, Plan
  // included: asking would only teach people to click Allow unread.
  if (memoryTool(tool)) return ALLOW;
  // Conn skills (phase 6). Listing and reading one change nothing. A save
  // writes Conn's library, never the project, and is shown with Undo, or is
  // a proposal the person decides on Conn's own card, so it asks for no CLI
  // card either (a card is never two cards); Plan refuses it, being a write.
  const skill = skillTool(tool);
  if (skill === SAVE_SKILL) return mode === 'plan' ? deny('plan mode only reads') : ALLOW;
  if (skill) return ALLOW;
  // Recall (phase 5b): search_history and read_history read the teammate's
  // own history and work writes Conn's own list, never the project, so all
  // three go in every mode, Plan included.
  // The vault tools ask the person themselves when a use needs it.
  if (recallTool(tool) || githubTool(tool) || gmailTool(tool) || vaultTool(tool)) return ALLOW;
  // The messenger (phase 6c). A card only asks the person, so it goes in
  // every mode, Plan included. Project work's status only reads. Starting
  // or stopping work hands it on rather than doing any here, like a message
  // to a teammate: the project session's own mode and cards judge what it
  // does, and delegations.js shows a card when that mode is freer than this
  // chat's. Plan starts none.
  if (actionTool(tool)) return ALLOW;
  const work = workTool(tool);
  if (work === WORK_STATUS) return ALLOW;
  if (work) return mode === 'plan' ? deny('plan mode does not start work') : ALLOW;

  if (mode === 'bypass') return ALLOW;

  if (mode === 'plan') {
    if (tool === 'ExitPlanMode') return ask();
    return deny(browser ? 'plan mode only looks at the page' : 'plan mode only reads');
  }

  if (reach.leavesSandbox) return ask('runs outside Codex\'s sandbox');

  if (mode === 'auto') {
    if (browser) return ALLOW;
    if (WRITES.has(tool) && !reach.outside) return ALLOW;
    if (tool === 'Bash') {
      const why = riskOf(input?.command);
      return why ? ask(why) : ALLOW;
    }
  }

  return ask(WRITES.has(tool) && reach.outside ? `writes outside this chat's folders: ${reach.outside}` : undefined);
}

// Codex has no SDK layer in front of this, so it uses the same decision.
function decideCodex(mode, tool, input, reach) {
  return decide(mode, tool, input, reach);
}

module.exports = {
  SDK_MODE, CODEX_MODE, DEFAULT_MODE, MODES, isMode, everyMode, normalizeMode, decide, decideCodex, riskOf, READ_ONLY,
  browserTool, teamTool, routineTool, hireTool, memoryTool, skillTool, recallTool, actionTool, workTool,
};
