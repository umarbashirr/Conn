/* The messenger view of a teammate's chat (teammates phase 6c, spec sections
   2 and 3), as pure functions: which rows a transcript draws as a messenger,
   and the one presence word every surface reads. No JSX, so
   scripts/messenger-check.mjs can hold the rules.

   A teammate's chat shows the person's messages, the teammate's final
   message of each turn, quiet lines (a message to a teammate, a routine, a
   saved skill, project work), cards (ask_person, its own permission requests,
   a paused team) and failures. Everything else a turn did is hidden from the
   stream and kept for the Steps sheet on its message. */
import { stepWord } from './browser-steps.js';
import { actionTool } from '../../../shared/action-tool.js';
import { workTool, START, STOP, MODE_LABEL } from '../../../shared/work-tool.js';
import { teamTool } from '../../../shared/team-message.js';
import { routineTool, CREATE, UPDATE } from '../../../shared/routine-tool.js';
import { skillTool, SAVE } from '../../../shared/skill-tool.js';
import { startsTurn } from '../../../shared/turn-start.js';

/* What a tool call draws as in the messenger: a line, a card, or nothing. */
export function toolPlace(name) {
  if (actionTool(name)) return 'card';
  const work = workTool(name);
  if (work === START || work === STOP) return 'line';
  if (teamTool(name)) return 'line';
  const routine = routineTool(name);
  if (routine === CREATE || routine === UPDATE) return 'line';
  if (skillTool(name) === SAVE) return 'line';
  return null;
}

const isTop = (it) => !it.parent;
const hasText = (it) => it.kind === 'assistant' && typeof it.text === 'string' && it.text.trim();

/* The rows, in order. `items` is the transcript as Items has it once the
   settled permission marks and the memory calls are taken out (`rest`).
   `memTurns` maps an item id to its turn's Memory facts, `days` an item id to
   its day line, as the developer view uses them. Returns { rows, standsFor },
   where standsFor maps every hidden item id to the id of the row drawn in its
   place (a jump to a hidden row lands there). */
export function messengerRows(items, { busy = false, memTurns = null, days = null } = {}) {
  const rows = [];
  const standsFor = new Map();
  const top = (items || []).filter(isTop);
  // Turns: each starts at a message to the agent; anything before the first
  // (a handoff row, a resumed chat's head) is a turn of its own.
  const turns = [];
  let cur = null;
  for (const it of top) {
    if (startsTurn(it) || !cur) {
      cur = { items: [] };
      turns.push(cur);
    }
    cur.items.push(it);
  }

  turns.forEach((turn, n) => {
    const live = busy && n === turns.length - 1;
    // The turn's message is its last text; while the turn runs the typing
    // bubble stands in for it (decision 5 of section 15).
    const final = live ? null : turn.items.findLast(hasText) || null;
    const steps = [];
    const out = [];
    let memory = null;
    for (const it of turn.items) {
      if (memTurns?.get(it.id)) memory = memTurns.get(it.id);
      if (startsTurn(it)) {
        const day = days?.get(it.id);
        if (day) out.push({ kind: 'day', id: `${it.id}:day`, label: day });
        if (it.kind === 'user') out.push({ kind: 'person', id: it.id, item: it });
        continue;
      }
      if (it === final) {
        out.push({ kind: 'bot', id: it.id, item: it, steps });
        continue;
      }
      if (it.kind === 'handoff') { out.push({ kind: 'line', id: it.id, item: it }); continue; }
      if (it.kind === 'teampause') { out.push({ kind: 'card', id: it.id, item: it }); continue; }
      if (it.kind === 'perm') {
        if (!it.decided) { out.push({ kind: 'card', id: it.id, item: it }); continue; }
        // A Deny changes what the bot can say, so it stays as a quiet line.
        if (it.decided === 'deny') { out.push({ kind: 'line', id: it.id, item: it }); continue; }
        steps.push(it);
        continue;
      }
      if (it.kind === 'tool') {
        const place = toolPlace(it.name);
        if (place) { out.push({ kind: place, id: it.id, item: it }); continue; }
      }
      if (it.kind === 'note' && (it.turnError || it.error)) { out.push({ kind: 'error', id: it.id, item: it }); continue; }
      // A backup model taking over (spec 16) says so in the chat,
      // and so do a retry under way and a CLI's warning.
      if (it.kind === 'note' && (it.fallback || it.notice === 'retry' || it.notice === 'warning')) { out.push({ kind: 'line', id: it.id, item: it }); continue; }
      steps.push(it);
    }
    // A turn with no message (still running, or it only sent a card) keeps
    // its steps for no row; a hidden item then stands for the turn's head.
    const head = out.find((r) => r.kind === 'bot') || out.find((r) => r.kind === 'person') || out[0];
    for (const s of steps) if (head) standsFor.set(s.id, head.id);
    rows.push(...out);
    if (memory) rows.push({ kind: 'memory', id: `${memory.id}:memory`, turn: memory });
  });
  return { rows: personRuns(rows), standsFor };
}

export const RUN_GAP_MS = 5 * 60_000;

/* Where each of the person's messages stands in a run of them: 'solo',
   'first', 'middle' or 'last'. Messages sent one after another within
   RUN_GAP_MS read as one thought, so their bubbles close up. Any other row
   between two messages ends the run, and a message with no send time never
   joins one, since there is no telling how far apart they were. A turn's
   Memory row is the exception: every turn has one, and it draws nothing
   unless the turn saved something. */
export function personRuns(rows, gap = RUN_GAP_MS) {
  const seen = rows.filter((r) => r.kind !== 'memory');
  const joins = (a, b) => a?.kind === 'person' && b?.kind === 'person'
    && Number.isFinite(a.item?.sentAt) && Number.isFinite(b.item?.sentAt)
    && Math.abs(b.item.sentAt - a.item.sentAt) <= gap;
  const place = new Map();
  seen.forEach((r, i) => {
    if (r.kind !== 'person') return;
    const up = joins(seen[i - 1], r);
    const down = joins(r, seen[i + 1]);
    place.set(r, up ? (down ? 'middle' : 'last') : (down ? 'first' : 'solo'));
  });
  return rows.map((r) => (place.has(r) ? { ...r, run: place.get(r) } : r));
}

/* The id of the row a jump to `id` should land on: itself when drawn, else
   the row that stands for it. */
export function hiddenTarget(plan, id) {
  if (!plan || !id) return id;
  if (plan.rows.some((r) => r.id === id)) return id;
  return plan.standsFor.get(id) || id;
}

const LIVE_WORK = new Set(['queued', 'starting', 'working', 'waiting']);

/* typing, working or idle (spec section 2). `chat` is { busy, items };
   `work` the teammate's project work entries; `waitingOn` whether a message
   it sent a teammate is unanswered. */
export function presenceOf(chat, { work = [], waitingOn = false } = {}) {
  if (chat?.busy) {
    const top = (chat.items || []).filter(isTop);
    const last = top[top.length - 1];
    if (last?.kind === 'assistant' && last.streaming) return 'typing';
    return 'working';
  }
  if ((work || []).some((e) => LIVE_WORK.has(e.state))) return 'working';
  if (waitingOn) return 'working';
  return 'idle';
}

export const PRESENCE_WORD = { typing: 'typing…', working: 'working…', idle: '' };

/* What a busy teammate is doing this moment, for the line beside its bot at
   the foot of the chat: typing, thinking, or the tool it is in, in plain
   words ("reading index.html", "opening example.com"). A slow model can take
   a minute over a turn, and a bare "working…" for all of it reads as stuck;
   this changes as each step does. The gap between two steps is the model
   deciding what to do next, so it reads as thinking. `browserTool` is the
   browser step under way, which a batch of them does not say itself. */
export function activityOf(items = [], { browserTool = '' } = {}) {
  const top = items.filter(isTop);
  const last = top[top.length - 1];
  if (last?.kind === 'assistant' && last.streaming) return 'typing…';
  if (last?.kind === 'tool' && (last.state === 'input-available' || last.state === 'input-streaming')) return `${doing(last.name, last.input, browserTool)}…`;
  if (last?.kind === 'agent' && last.status === 'running') return 'handing off a task…';
  return 'thinking…';
}

function doing(tool, raw, browserTool) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const name = String(tool || '').replace(/^mcp__[^_]+__/, '').replace(/^conn[-_]/, '');
  const file = base(input.file_path || input.path || input.notebook_path || input.filePath);
  switch (name) {
    case 'Bash': case 'shell': case 'bash': return 'running a command';
    case 'Read': case 'read': return file ? `reading ${file}` : 'reading files';
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': case 'edit': return file ? `editing ${file}` : 'editing files';
    case 'Write': case 'write': return file ? `writing ${file}` : 'writing a file';
    case 'Grep': case 'Glob': case 'grep': case 'glob': return 'searching the files';
    case 'WebFetch': case 'webfetch': return input.url ? `reading ${host(input.url)}` : 'reading a page';
    case 'WebSearch': case 'websearch': return 'searching the web';
    case 'Skill': case 'skill': return 'reading a skill';
    case 'execute': return 'working through its tools';
    case 'message_teammate': return input.to ? `messaging ${input.to}` : 'messaging a teammate';
    case 'start_project_work': return input.project ? `handing work to ${input.project}` : 'handing off work';
    case 'edit_teammate': return input.teammate ? `changing ${input.teammate}` : 'changing a teammate';
    case 'create_teammate': return input.name ? `adding ${input.name}` : 'adding a teammate';
    case 'ToolSearch': return 'getting its tools ready';
    case 'TodoWrite': case 'todowrite': return 'planning the steps';
    case 'vault_list': case 'vault_fill': case 'vault_request': return 'using the vault';
    case 'remember': case 'update_memory': return 'remembering';
    case 'search_history': case 'read_history': return 'looking back through past chats';
    default:
      if (name === 'browser_navigate' && input.url) return `opening ${host(input.url)}`;
      if (/^browser_/.test(name)) return (name === 'browser_batch' ? stepWord(browserTool) : stepWord(name)) || 'using the browser';
      if (/routine/.test(name)) return 'setting up a routine';
      return outside(tool) || 'working';
  }
}

// Somebody else's MCP server is named; Conn's own have words above.
function outside(tool) {
  const server = /^mcp__(.+?)__/.exec(String(tool || ''))?.[1].replace(/^claude_ai_/, '').replace(/_+/g, ' ');
  return server && !/^(conn\b|preview$)/.test(server) ? `using ${server}` : '';
}

const base = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
const host = (u) => {
  try { return new URL(String(u)).host || String(u); } catch { return String(u || '').slice(0, 60); }
};

/* What a teammate asks to do, in plain words for its card's title (spec
   section 7.1): "run a command", "edit index.html", "fetch example.com".
   The detail itself (the command, the diff) goes under Details. */
export function plainAsk(tool, input = {}) {
  const name = String(tool || '').replace(/^mcp__[^_]+__/, '');
  switch (name) {
    case 'Bash': case 'PowerShell': case 'Monitor': return 'run a command';
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `edit ${base(input.file_path || input.notebook_path) || 'a file'}`;
    case 'Write': return `write ${base(input.file_path) || 'a file'}`;
    case 'Read': return `read ${base(input.file_path) || 'a file'}`;
    case 'WebFetch': return `fetch ${host(input.url)}`;
    case 'WebSearch': return 'search the web';
    default: {
      if (/^browser_navigate$/.test(name)) return `open ${host(input.url)}`;
      if (/^browser_/.test(name)) return 'use the browser';
      if (/routine/.test(name)) return 'set up a routine';
      if (name === 'start_project_work') return `start work in ${input.project || 'a project'}${MODE_LABEL[input.mode] ? ` in ${MODE_LABEL[input.mode]}` : ''}`;
      if (name === 'message_teammate') return `message ${input.to || 'a teammate'}${MODE_LABEL[input.mode] ? `, who works in ${MODE_LABEL[input.mode]}` : ''}`;
      if (name === 'edit_teammate') return `change ${input.teammate || 'a teammate'}`;
      if (name === 'create_teammate') return `add ${input.name || 'a teammate'} to the team`;
      if (name === 'vault_request') return 'use something from your vault';
      if (name === 'vault_fill') return 'fill a form from your vault';
      if (name === 'github_read') return `read GitHub ${input.kind === 'pulls' ? 'pull requests' : 'issues'}`;
      if (name === 'gmail_read') return `read Gmail ${input.kind === 'threads' ? 'threads' : 'messages'}`;
      return `use ${name}`;
    }
  }
}
