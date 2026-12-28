'use strict';
/* What an approval request will do, for the person who decides it: the lines on
   the desktop card, on the phone's and in its notification.

   Two sources, never mixed. `lines` are Conn's own, worked out from the call by
   fixed rules (explain-command.js for a shell command). `says` is what the
   agent wrote about it, and is always shown as the agent's words, since an
   agent can be wrong or misled by a page it read. Nothing in `says` changes a
   line. What is allowed is decided elsewhere (main/modes.js). */
const { KINDS, around, explainCommand } = require('./explain-command');
const S = require('./explain-say');
const { toolLabel } = require('./tool-summary');
const { sentence } = require('./routine');
const { MODE_LABEL } = require('./work-tool');

const { cannot, step, one, q, some, low, up, place, thing, things, kindOf, awayKind, awayNote, names, deletes, site } = S;

const SAYS_MAX = 240;
const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const word = (text) => ({ text: String(text), open: false, names: [], quoted: true });

// ------------------------------------------------------------- commands

const weight = (steps) => Math.max(...steps.map((s) => (s.kinds.some((k) => k !== 'unknown') ? 2 : s.kinds.length)));

/* Which shell reads the command decides what it means. Claude's Bash tool is
   bash on every system. Another agent on Windows does not say, so the command
   is read both ways and the more serious reading is the one shown. */
function command(p, input, where, tool) {
  const said = Array.isArray(p.argv) && p.argv.length > 1 ? p.argv : [input.command, input.cmd, input.script].find((v) => typeof v === 'string' && v.trim()) ?? /^`([^]+)`$/.exec(str(input.title))?.[1];
  if (tool === 'PowerShell') return explainCommand(said, { ...where, shell: 'powershell' });
  if (!where.win || where.provider === 'claude' || Array.isArray(said)) return explainCommand(said, { ...where, shell: 'bash' });
  if (/^\s*"?[^"\s]*(powershell|pwsh|cmd)(\.exe)?"?\s/i.test(said)) return explainCommand(said, { ...where, shell: 'cmd' });
  const read = ['powershell', 'bash'].map((shell) => explainCommand(said, { ...where, shell }));
  return weight(read[1]) > weight(read[0]) ? read[1] : read[0];
}

// ------------------------------------------------------------- files

const fileOf = (i) => str(i.file_path || i.path || i.filePath || i.notebook_path || i.target_file) || str(list(i.locations).map((l) => l?.path || l)[0]);

// One line for each thing done to files, so ten changed files are one line.
function patch(files, E) {
  const of = (kind) => files.filter((f) => (f.kind || 'update') === kind && !f.movePath).map((f) => word(f.path));
  const moved = files.filter((f) => f.movePath);
  const say = (verb, args, kinds = [], note = '') => { const l = things(args, E); return l.length ? [step(`${verb} ${names(l)}`, [...kinds, ...awayKind(l)], awayNote(l), note)] : []; };
  const gone = of('delete');
  const fresh = of('add');
  return [
    ...(gone.length ? [deletes(gone, E)] : []),
    ...say('Creates', fresh.filter((w) => kindOf(place(w, E), E) !== 'file')),
    ...say('Replaces', fresh.filter((w) => kindOf(place(w, E), E) === 'file'), ['overwrite'], 'What is there now is lost.'),
    ...say('Changes', of('update')),
    ...moved.map((f) => S.carries('Moves', [word(f.path), word(f.movePath)], E)),
  ];
}

function edits(p, i, E) {
  const files = list(i.files).filter((f) => str(f?.path));
  if (p.act === 'delete') return deletes(files.length ? files.map((f) => word(f.path)) : fileOf(i) ? [word(fileOf(i))] : [], E);
  if (p.act === 'move') return cannot(fileOf(i) ? `Moves ${thing(word(fileOf(i)), E).said}` : 'Moves files', 'Conn cannot tell where to.', fileOf(i) ? awayKind([place(word(fileOf(i)), E)]) : []);
  if (files.length) return patch(files, E);
  if (!fileOf(i)) return cannot('Changes files', 'Conn cannot tell which.');
  const l = [thing(word(fileOf(i)), E)];
  if (i.edit_mode === 'delete') return step(`Deletes a cell from ${l[0].said}`, ['delete', ...awayKind(l)], awayNote(l));
  return step(`Changes ${l[0].said}`, awayKind(l), awayNote(l), i.replace_all === true && 'Every place with that text is changed.');
}

function writes(p, i, E) {
  if (!fileOf(i)) return edits(p, i, E);
  const at = place(word(fileOf(i)), E);
  const is = kindOf(at, E);
  if (is === null && E.knows) return step(`Creates the file ${at.said}`, awayKind([at]), awayNote([at]));
  return step(is ? `Replaces everything in the file ${at.said}` : `Writes the file ${at.said}`, ['overwrite', ...awayKind([at])], awayNote([at]), is ? 'What is there now is lost.' : 'If it exists, what is in it is replaced.');
}

function looks(verb, i, E) {
  const at = fileOf(i);
  if (!at) return step(`${verb} this project’s files`);
  const l = [thing(word(at), E)];
  return step(`${verb} ${l[0].said}`, awayKind(l), awayNote(l), away(l) && 'The agent will see what is in it.');
}
const away = (l) => l.some((x) => x.outside);

// ------------------------------------------------------------- the web

function page(url, verb) {
  const s = site(str(url));
  const sent = /[?#]([^]+)$/.exec(str(url))?.[1] || '';
  return step(`${verb} ${s.said}`, sent.length > 40 && !s.local ? ['send'] : [], sent && !s.local && `The address also hands it this text: “${S.clip(S.clean(sent), 80)}”.`);
}

const AS_YOU = 'On a site you are signed in to, it acts as you.';
const BROWSER = {
  browser_navigate: (i) => page(i.url, 'In Conn’s browser, opens'),
  browser_tab_new: (i) => (i.url ? page(i.url, 'In a new tab of Conn’s browser, opens') : step('Opens a new tab in Conn’s browser')),
  browser_click: () => step('Clicks something on the page in Conn’s browser', [], AS_YOU),
  browser_drag: () => step('Drags something on the page in Conn’s browser', [], AS_YOU),
  browser_fill: (i) => step(`Types “${S.clip(S.clean(str(i.value)), 80)}” into the page in Conn’s browser`),
  browser_type: (i) => step(`Types “${S.clip(S.clean(str(i.text)), 80)}” into the page in Conn’s browser`),
  browser_press: (i) => step(`Presses ${q(str(i.key))} on the page in Conn’s browser`, [], AS_YOU),
  browser_select: (i) => step(`Chooses “${S.clip(S.clean(str(i.value)), 80)}” on the page in Conn’s browser`),
  browser_upload: (i, E) => { const l = things(list(i.files).map(word), E); return step(`Gives ${names(l) || 'files'} to the page in Conn’s browser, which can send ${l.length > 1 ? 'them' : 'it'} to its site`, ['send', ...awayKind(l)], awayNote(l)); },
  browser_evaluate: () => cannot('Runs code inside the page in Conn’s browser'),
  browser_record: () => step('Records the page in Conn’s browser'),
  browser_hover: () => step('Moves the mouse over the page in Conn’s browser'), browser_scroll: () => step('Scrolls the page in Conn’s browser'),
  browser_back: () => step('Goes back a page in Conn’s browser'), browser_forward: () => step('Goes forward a page in Conn’s browser'), browser_reload: () => step('Loads the page in Conn’s browser again'),
  browser_tab_select: () => step('Switches to another tab in Conn’s browser'), browser_tab_close: () => step('Closes a tab in Conn’s browser'),
  browser_viewport: () => step('Changes the size of the page in Conn’s browser'), browser_show: () => step('Shows or hides Conn’s browser'), browser_highlight: () => step('Points something out on the page in Conn’s browser'),
};

// ------------------------------------------------------------- Conn's own tools

const FREE = 'It works in Full bypass, so it asks nobody before it acts.';
const inMode = (mode) => (MODE_LABEL[mode] ? `, in ${MODE_LABEL[mode]}` : '');
const CONN = {
  create_routine: (i) => step(`Sets up ${str(i.name) ? `the routine ${q(i.name)}` : 'a routine'} that runs by itself${when(i)}`, [], 'It runs while you are away too.'),
  update_routine: (i) => (i.delete === true ? step('Deletes a routine', ['delete']) : i.on === false ? step('Turns off a routine') : step(`Changes a routine${i.schedule ? `, to run${when(i).slice(1)}` : ''}`, [], 'It runs while you are away too.')),
  create_teammate: (i) => step(`Adds ${str(i.name) ? q(i.name) : 'a teammate'} to your team, an agent that can work and message the others`, [], i.mode === 'bypass' && FREE),
  edit_teammate: (i) => step(`Changes how ${str(i.teammate) ? q(i.teammate) : 'a teammate'} is set up`, [], i.mode === 'bypass' && FREE),
  start_project_work: (i) => step(`Starts a separate agent in the project ${q(str(i.project) || '')}${inMode(i.mode)}`, [], i.mode === 'bypass' ? FREE : 'It works on the task below.'),
  message_teammate: (i) => step(`Sends the message below to ${q(str(i.to) || 'a teammate')}, who acts on it${inMode(i.mode)}`, [], i.mode === 'bypass' && FREE),
  vault_fill: (i) => step(`Fills in your ${some(list(i.fields).map((f) => q(f))) || 'details'} on ${q(str(i.page) || 'the page', 80)}`, ['send'], 'The agent never sees what is filled in.'),
  github_read: (i) => step(`Reads ${i.kind === 'pulls' ? 'pull requests' : 'issues'} from GitHub`), gmail_read: () => step('Reads your Gmail'),
  browser_preview_start: (i, E, p, where) => (str(i.command) ? [step(`Starts the server ${q(str(i.name))} from this project’s launch file`), ...explainCommand(i.command, { ...where, shell: 'bash' })] : cannot(`Starts the server ${q(str(i.name))}`)),
  ...BROWSER,
};
function when(i) {
  try { return i.schedule ? `, ${low(sentence(i.schedule))}` : ''; } catch { return ''; }
}

// ------------------------------------------------------------- everything else

// Codex asking for more than its sandbox gives, until its turn ends.
function grants(i, E) {
  const { network, fileSystem, ...more } = i.permissions && typeof i.permissions === 'object' ? i.permissions : {};
  const { read, write, ...others } = fileSystem && typeof fileSystem === 'object' ? fileSystem : {};
  const reach = (verb, v) => { const l = things(list(v).filter((x) => typeof x === 'string').map(word), E, true); return l.length ? [step(`Lets the agent ${verb} ${names(l)}`, awayKind(l), awayNote(l))] : []; };
  const odd = [...Object.values(more), ...Object.values(others)].some((v) => v && (typeof v !== 'object' || Object.keys(v).length));
  const said = [...(network?.enabled ? [step('Lets the agent use the internet', ['send'])] : []), ...reach('change files in', write), ...reach('read', read)];
  return [...said, ...(odd || !said.length ? [cannot('Gives the agent more access to this computer', 'Conn cannot tell how much.')] : [])];
}

const HOST = {
  Bash: (i, E, p, where) => command(p, i, where, 'Bash'), PowerShell: (i, E, p, where) => command(p, i, where, 'PowerShell'),
  Monitor: (i, E, p, where) => (str(i.command) ? command(p, i, where, 'Bash') : null),
  Edit: (i, E, p) => edits(p, i, E), MultiEdit: (i, E, p) => edits(p, i, E), NotebookEdit: (i, E, p) => edits(p, i, E), Write: (i, E, p) => writes(p, i, E),
  Read: (i, E) => looks('Reads', i, E), NotebookRead: (i, E) => looks('Reads', i, E), Grep: (i, E) => looks(`Searches${str(i.pattern) ? ` for ${q(i.pattern, 40)} in` : ''}`, i, E), Glob: (i, E) => looks('Lists files in', i, E),
  WebFetch: (i) => (str(i.url) ? page(i.url, 'Reads a page from') : cannot('Reads a page from the internet', 'Conn cannot tell which.')),
  WebSearch: (i) => step(`Searches the web${str(i.query) ? ` for “${S.clip(S.clean(i.query), 80)}”` : ''}`),
  ExitPlanMode: () => step('Lets the agent stop planning and start on the plan'),
  Agent: () => step('Starts a second agent to do part of the work'), Task: () => step('Starts a second agent to do part of the work'),
  Permissions: (i, E) => grants(i, E),
};

function linesOf(p, input, E, where) {
  const name = str(p.tool);
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) || [];
  const label = toolLabel(name);
  // Another server can name a tool anything, and an ACP agent can give a call
  // any title, so only a call known to be Conn's own gets Conn's words for it.
  if (server && !/^(conn|preview)$/.test(server)) return cannot(`Uses ${q(tool)} from the connector ${q(server.replace(/^claude_ai_/, '').replace(/_+/g, ' '))}`);
  if (Object.hasOwn(CONN, label) && (!p.act || p.own)) return CONN[label](input, E, p, where);
  if (name === 'MCP') return str(input.url) ? page(input.url, 'In your browser, opens') : cannot(`Answers yes to the connector ${q(str(input.server) || 'that asks')}`, 'Conn cannot tell what it does then.');
  // Without a kind from the agent (`act`), the name is only a title it wrote.
  if (Object.hasOwn(HOST, name) && (p.act !== 'other' || list(input.files).length)) return HOST[name](input, E, p, where) || cannot(`Uses ${q(label)}`);
  return cannot(`Uses the tool ${q(label || 'it did not name')}`);
}

/* The agent's own words, made safe to put on a card: one line, nothing hidden
   in it, and short. Null when it said nothing. */
const oneLine = (text) => S.clean(str(text).replace(/```[^]*?(```|$)/g, ' ').replace(/^\s*\|.*$/gm, ' ').replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/[*`]/g, ''));
const short = (t) => (!t ? null : t.length > SAYS_MAX ? `${t.slice(0, SAYS_MAX - 1).trimEnd()}…` : t);
const quote = (text) => short(oneLine(text));

/* The last thing written before the call: its closing sentence or two. "Sure."
   on its own says nothing about why. The dot in `a.js`, `1.2` or "e.g. the" ends
   no sentence. */
function closing(text) {
  const t = oneLine(str(text).trim().split(/\n\s*\n/).pop());
  if (!t || t.split(' ').length < 4) return null;
  return short(t.split(/(?<=[.!?])\s+(?=\P{Ll})/u).slice(-2).join(' '));
}

/**
 * @param {{ tool?: string, input?: any, argv?: unknown, act?: string, own?: boolean, said?: string, reason?: string }} ask The request, as main sends it: `argv` a command as its words, `act` the kind
 *   an ACP agent gave the call and `own` that it is Conn's own tool, `said` a reason the agent gave with it.
 * @param {Parameters<typeof explainCommand>[1] & { provider?: string, before?: string }} [where] What is around it; `before` is what the agent wrote just before.
 * @returns {{ lines: { text: string, kinds: string[] }[], summary: string, says: string|null, by: string|null, why: string|null } | null} Null for a question, which explains itself. `by` is who else said it,
 *   and `why` the mode's reason for asking, unless a line has said it.
 */
function explainAsk(ask, where = {}) {
  if (/(^|__)(AskUserQuestion|vault_request)$/.test(str(ask?.tool))) return null;
  const input = ask.input && typeof ask.input === 'object' ? ask.input : {};
  let lines;
  try {
    const near = { ...where, cwd: str(input.cwd) || where.cwd, project: where.project || where.cwd };
    lines = one(linesOf(ask, input, around(near), near)).map((s) => ({ text: s.text, kinds: [...new Set(s.kinds)] }));
  } catch {
    lines = [cannot('Asks to do something Conn could not read')];
  }
  const server = ask.tool === 'MCP' && str(input.message) ? str(input.server) || 'The connector' : null;
  const says = server ? quote(input.message) : quote(ask.said) || closing(where.before) || quote(input.description);
  const top = [...lines].sort((a, b) => weight([b]) - weight([a]))[0];
  const more = lines.length - 1;
  const bad = lines.filter((l) => l !== top && weight([l]) > 1).length;
  // The lines have already said a file is outside.
  const why = str(ask.reason) && !(/^(reads|writes) outside this chat/.test(ask.reason) && away(lines.map((l) => ({ outside: l.kinds.includes('outside') })))) ? ask.reason : null;
  return { lines, summary: `${top.text}${more ? ` There ${more > 1 ? `are ${more} more steps` : 'is 1 more step'}${bad ? `, ${bad === more ? '' : `${bad} of them `}to look at closely` : ''}.` : ''}`, says, by: server, why };
}

module.exports = { KINDS, explainAsk };
