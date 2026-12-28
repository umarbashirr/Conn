'use strict';
/* create_teammate and edit_teammate: the lead adds a teammate to the team, and
   changes one that is on it, projects included. Shaped like
   routine-tool.js: one definition read by Claude's in-process server
   (main/agent.js), Conn's MCP server for codex and the ACP agents
   (mcp/server.js), the policy code (main/modes.js,
   providers/acp-session.js), main, which judges and saves (main/hire.js),
   and the window's tool lines. Results are plain text; a refusal starts
   "Not added:" or "Not changed:".

   Only the lead is offered them, and only a turn the person started may use
   them: a teammate's message or a routine run cannot change the team. Without
   it a lead asked for "a bot for reviewing" reaches for its own CLI's
   agent files (.opencode/agents, .claude/agents), which Conn never shows. */

const NAME = 'create_teammate';
const EDIT = 'edit_teammate';
const NAMES = [NAME, EDIT];
const ROUTES = new Set(NAMES);

// The levels a teammate's effort may be set to: main's EFFORT list.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Bypass is the person's to give, never the lead's.
const MODES = ['plan', 'ask', 'auto'];
// Takes a setting back to what it falls back on.
const DEFAULT = 'default';

const DESCRIPTION = 'Add a new teammate to the person\'s team in Conn: an agent with its own name, role, instructions, agent and model, '
  + 'which the person can then talk to by name and you can hand work to. Use it whenever the person asks for a new bot, agent, '
  + 'assistant or teammate. Leave agent and model out to use your own; a model or agent this computer does not have is refused with the ones it has. '
  + 'Give them the projects the person names, each with its own agent, model, effort and mode when they say so.';

const EDIT_DESCRIPTION = 'Change a teammate already on the person\'s team in Conn, yourself included: name, role, instructions, agent, model, effort, mode, folder, '
  + 'and the projects they may start work in, each with its own agent, model, effort and mode. Pass only what changes; the rest stays. '
  + 'With the teammate alone it changes nothing and tells you how they are set up now. Do that before changing instructions, since the new ones replace the old ones whole. '
  + 'Use it whenever the person asks to edit, rename, move or reassign a teammate. Deleting one, and Full bypass, are the person\'s own to do.';

function projectsSchema(z, what) {
  return z.array(z.object({
    project: z.string().describe('The project\'s name as Conn shows it, or its folder by full path.'),
    agent: z.string().optional().describe('The agent work there runs on: claude, codex, opencode, cursor, grok or copilot. "default" is the teammate\'s own.'),
    model: z.string().optional().describe('The model work there runs on, by id or name as that agent lists it. "default" is the teammate\'s own.'),
    effort: z.enum([...EFFORTS, DEFAULT]).optional().describe('How hard the model thinks there.'),
    mode: z.enum([...MODES, DEFAULT]).optional().describe('The permission mode work there runs in.'),
  })).optional().describe(what);
}

function schema(z) {
  return {
    name: z.string().describe('A short name the person will call them by, such as "Builder" or "Ada".'),
    role: z.string().optional().describe('A word or two shown beside the name, such as "Code reviewer". At most 32 characters.'),
    instructions: z.string().optional().describe('Their standing instructions: what they do, how, and what they never do. Written to them, as "You ...".'),
    agent: z.string().optional().describe('The agent they run on: claude, codex, opencode, cursor, grok or copilot. Default: the agent you run on.'),
    model: z.string().optional().describe('The model, by id or name as the agent lists it, such as "opus" or "claude-opus-5-5". Default: the agent\'s own default.'),
    effort: z.enum(EFFORTS).optional().describe('How hard the model thinks, where the agent supports it. Default: the agent\'s own.'),
    mode: z.enum(MODES).optional().describe('Their permission mode: plan (only reads), ask (the default: asks before changes) or auto.'),
    folder: z.string().optional().describe('The folder their chats run in, by full path. Default: a folder of their own, ~/Conn/<name>.'),
    projects: projectsSchema(z, 'The projects they may start work in. Leave a project\'s agent, model, effort and mode out to use the teammate\'s own.'),
  };
}

function editSchema(z) {
  return {
    teammate: z.string().describe('Who to change, by the name they have now.'),
    name: z.string().optional().describe('A new name.'),
    role: z.string().optional().describe('A word or two shown beside the name. At most 32 characters; "" takes it off.'),
    instructions: z.string().optional().describe('Their standing instructions, all of them: this replaces what they have. Written to them, as "You ...".'),
    agent: z.string().optional().describe('The agent they run on: claude, codex, opencode, cursor, grok or copilot. Another agent starts on its own default model unless you name one.'),
    model: z.string().optional().describe('The model, by id or name as the agent lists it. "default" is the agent\'s own default.'),
    effort: z.enum([...EFFORTS, DEFAULT]).optional().describe('How hard the model thinks, where the agent supports it.'),
    mode: z.enum(MODES).optional().describe('Their permission mode: plan (only reads), ask (asks before changes) or auto.'),
    folder: z.string().optional().describe('The folder their chats run in, by full path.'),
    projects: projectsSchema(z, 'Projects to give them, or ones they have to change. The projects you do not name stay as they are.'),
    remove_projects: z.array(z.string()).optional().describe('Projects to take from them, by name.'),
  };
}

const DESCRIPTIONS = { [NAME]: DESCRIPTION, [EDIT]: EDIT_DESCRIPTION };
const SCHEMAS = { [NAME]: schema, [EDIT]: editSchema };

// An edit_teammate call that names only the teammate reads and changes nothing.
const editReads = (input) => !Object.entries(input || {}).some(([k, v]) => k !== 'teammate' && !k.startsWith('__') && v !== undefined && v !== null);

/* The names the tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). */
const HIRE_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(create_teammate|edit_teammate)$/;
const hireTool = (name) => (typeof name === 'string' && HIRE_NAME.exec(name)?.[1]) || null;

const NOT_ADDED = 'Not added: ';
const notAdded = (why) => `${NOT_ADDED}${why}`;
const NOT_CHANGED = 'Not changed: ';
const notChanged = (why) => `${NOT_CHANGED}${why}`;
const refusalFor = (name) => (name === EDIT ? notChanged : notAdded);
const isRefusal = (text) => /^Not (added|changed): /.test(String(text || ''));

// The id at the end of a result, in brackets: how the chat's line finds it.
const idOf = (text) => {
  const m = /\[(tm_[a-z0-9]{6,32})\]\s*$/.exec(String(text || ''));
  return m ? m[1] : null;
};

const list = (items) => items.join(', ');

const REFUSE = {
  notTeammate: () => 'only a teammate\'s chat can add or change teammates.',
  notLead: () => 'only the team\'s lead, or a teammate allowed to add and change teammates, does that. Tell the person to do it from Teammates in Conn.',
  notPerson: () => 'only a turn the person started can add or change a teammate. Suggest it to the person instead.',
  agent: (want, installed) => `there is no agent "${want}" on this computer. Installed: ${list(installed) || 'none'}.`,
  notInstalled: (want, installed) => `${want} is not installed on this computer. Installed: ${list(installed) || 'none'}.`,
  model: (want, agent, models) => `${agent} has no model "${want}". Its models: ${list(models)}. Leave model out for its default.`,
  effort: (want) => `effort is one of ${list(EFFORTS)}, not "${want}".`,
  mode: (want) => `mode is one of ${list(MODES)}, not "${want}".${want === 'bypass' ? ' Full bypass is the person\'s to give, in the teammate\'s editor.' : ''}`,
  who: (want, names) => `there is no teammate "${want}". The team: ${list(names)}.`,
  noFolder: (dir) => `there is no folder ${dir} on this computer.`,
  project: (want, known) => `there is no project "${want}" in Conn. ${known.length ? `The ones it knows: ${list(known.map((p) => `${p.name} (${p.dir})`))}.` : ''} Any other folder works by its full path.`,
  whichProject: (want, dirs) => `more than one project is called "${want}": ${list(dirs)}. Name the one meant by its full path.`,
  notTheirs: (want, who, names) => `${want} is not one of ${who}'s projects. Theirs: ${list(names) || 'none'}.`,
  noProjectName: () => 'each project needs its name or folder in "project".',
  long: (what, max) => `keep the ${what} to ${max} characters.`,
  declined: (who) => `the person did not allow a change to ${who}. Ask them what they want instead, and do not try again on your own.`,
};

// `on` is { agent, model } as the person reads them; a project's says only
// what it does not take from the teammate.
const runs = (t, on) => [on.agent, on.model, t.effort && `${t.effort} effort`, t.mode && `${t.mode} mode`].filter(Boolean).join(' · ');
const projectsText = (projects) => projects.map((p) => `${p.name}${runs(p, p.on) ? ` (${runs(p, p.on)})` : ''}`).join(', ');

/* What the lead is told once one is saved. */
function addedText({ teammate, on, folder, projects }) {
  const role = teammate.role ? `, ${teammate.role},` : '';
  return `Added ${teammate.name}${role} to the team (${runs(teammate, on)}), working in ${folder}. `
    + `${projects.length ? `Projects: ${projectsText(projects)}. ` : ''}`
    + `The person can open them from Teammates in Conn${teammate.instructions ? '' : '; they have no instructions yet'}. [${teammate.id}]`;
}

const setUpText = ({ teammate, on, folder, projects }) => `${teammate.name}${teammate.role ? `, ${teammate.role}` : ''}: ${runs(teammate, on)}, working in ${folder}. `
  + `Projects: ${projectsText(projects) || 'none'}.`;
const changedText = (now) => `Changed. ${setUpText(now)} New chats with them start this way; one already open keeps the agent, model and mode it has. [${now.teammate.id}]`;
const readText = (now) => `${setUpText(now)}\nTheir instructions:\n${now.teammate.instructions.trim() || '(none)'}\n[${now.teammate.id}]`;

/* The sentences the lead is told, on the same channels as its other notes
   (the Claude system-prompt append, codex's developer instructions, the ACP
   preamble, the MCP server's instructions). */
const hireNote = (prefix = '', lead = true) => `${lead ? 'As the lead, w' : 'W'}hen the person asks for a new bot, agent, assistant or teammate, add it with ${prefix}${NAME}: `
  + 'that makes a Conn teammate they can talk to by name. Do not write agent or subagent files for your own CLI (such as .opencode/agents or .claude/agents) unless the person asks for exactly that. '
  + `To change a teammate, or give one a project to work in with the agent, model and effort the person names, use ${prefix}${EDIT}.`;

module.exports = {
  NAME, EDIT, NAMES, ROUTES, EFFORTS, MODES, DEFAULT, DESCRIPTIONS, SCHEMAS, hireTool, editReads,
  NOT_ADDED, notAdded, NOT_CHANGED, notChanged, refusalFor, isRefusal, idOf, REFUSE, addedText, changedText, readText, hireNote,
};
