'use strict';
// A project's dev servers, as `.claude/launch.json` lists them: the same file
// and shape Claude Desktop reads, so a project set up there works here.
//
//   { "version": "0.0.1", "configurations": [
//     { "name": "app", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"],
//       "port": 3100, "url"?: "...", "cwd"?: "web", "env"?: { ... } } ] }
//
// This reads the file and checks ports. Running a configuration is a terminal
// tab, which main and the window open together (see launch:start in index.js).
const fs = require('fs');
const net = require('net');
const path = require('path');
const { riskOf } = require('./modes');

const FILE = path.join('.claude', 'launch.json');
const STARTER = `${JSON.stringify({ version: '0.0.1', configurations: [] }, null, 2)}\n`;

const fileOf = (project) => path.join(project, FILE);

// A hand-edited file often carries a trailing comma or a // note, as VS Code's
// own launch.json allows. Both are dropped before parsing, outside strings.
function looseParse(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const end = /"(?:[^"\\]|\\.)*"/y;
      end.lastIndex = i;
      const m = end.exec(text);
      if (!m) { out += text.slice(i); break; }
      out += m[0];
      i += m[0].length - 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close < 0 ? text.length : close + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function configOf(raw, i) {
  if (!raw || typeof raw !== 'object') return { error: `configuration ${i + 1} is not an object` };
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `config ${i + 1}`;
  if (typeof raw.runtimeExecutable !== 'string' || !raw.runtimeExecutable.trim()) return { name, error: 'no runtimeExecutable' };
  const port = Number(raw.port);
  return {
    name,
    runtimeExecutable: raw.runtimeExecutable.trim(),
    runtimeArgs: Array.isArray(raw.runtimeArgs) ? raw.runtimeArgs.map(String) : [],
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : null,
    url: typeof raw.url === 'string' && raw.url ? raw.url : null,
    cwd: typeof raw.cwd === 'string' && raw.cwd ? raw.cwd : null,
    env: raw.env && typeof raw.env === 'object' ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, String(v)])) : {},
  };
}

/** @returns {{ file: string, exists: boolean, configurations: object[], error?: string }} */
function read(project) {
  const file = fileOf(project);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { file, exists: false, configurations: [] }; }
  let data;
  try { data = looseParse(text); } catch (e) { return { file, exists: true, configurations: [], error: `launch.json does not parse: ${e.message}` }; }
  const list = Array.isArray(data?.configurations) ? data.configurations : null;
  if (!list) return { file, exists: true, configurations: [], error: 'launch.json has no "configurations" list' };
  return { file, exists: true, configurations: list.map(configOf) };
}

// Writes the empty file when there is none, so the link to edit it has
// something to open. JSON takes no comments, so the example lives in the docs.
function ensure(project) {
  const file = fileOf(project);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, STARTER);
  }
  return FILE;
}

// Whether something accepts connections on the port, on either loopback: a
// dev server bound to ::1 only is as common as one bound to 127.0.0.1.
function listening(port, ms = 400) {
  const one = (host) => new Promise((resolve) => {
    const s = net.connect({ port, host });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(ms, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
  return Promise.all([one('127.0.0.1'), one('::1')]).then(([a, b]) => a || b);
}

const urlOf = (c) => c.url || (c.port ? `http://localhost:${c.port}/` : null);

// What to spawn for a configuration, in the folder and with the env it names.
// Windows will not start npm.cmd and the like without a shell.
function command(project, c) {
  const cwd = c.cwd ? path.resolve(project, c.cwd) : project;
  const env = { ...c.env, ...(c.port && !c.env.PORT ? { PORT: String(c.port) } : {}) };
  if (process.platform === 'win32') return { file: 'cmd.exe', args: ['/d', '/s', '/c', c.runtimeExecutable, ...c.runtimeArgs], cwd, env };
  return { file: c.runtimeExecutable, args: c.runtimeArgs, cwd, env };
}

// A configuration as a person would type it, with the folder and variables it sets.
const word = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
const line = (c) => [
  ...(c.cwd ? [`cd ${word(c.cwd)} &&`] : []),
  ...Object.entries(c.env).map(([k, v]) => `${k}=${word(v)}`),
  ...[c.runtimeExecutable, ...c.runtimeArgs].map(word),
].join(' ');

/* An agent's call to start a server, judged as the command it runs: what the
   permission card shows, and in Auto the same look a shell command gets. A
   name that is not in the file starts nothing, so it needs no more. */
function judge(project, name, mode, verdict) {
  const c = project ? read(project).configurations.find((x) => x.name === name && !x.error) : null;
  if (!c) return { verdict };
  const command = line(c);
  const why = mode === 'auto' && verdict.action === 'allow' ? riskOf(command) : null;
  if (verdict.action === 'allow' && !why) approve(project, name, command);
  return { verdict: why ? { action: 'ask', reason: why } : verdict, command };
}

/* The commands agents have been let start, by project and name. The file is
   read again when the server starts, and an agent can write to it while the
   card is up, so what starts has to be one of these. Nothing is kept for a
   call no one judged: Full bypass, or a permission rule of the person's own. */
const approved = new Map();
const approvalKey = (project, name) => JSON.stringify([path.resolve(project), name]);
function approve(project, name, command) {
  const key = approvalKey(project, name);
  approved.set(key, (approved.get(key) || new Set()).add(command));
}
function changed(project, c) {
  const lines = approved.get(approvalKey(project, c.name));
  return !!lines && !lines.has(line(c));
}

// Calls back when launch.json in a project changes, made, edited or removed.
// Watches the folder, since the file itself may not be there yet.
function watch(project, onChange) {
  let watcher = null;
  let timer = null;
  const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, 150); };
  const arm = () => {
    try {
      watcher = fs.watch(path.join(project, '.claude'), (_ev, name) => { if (!name || name === 'launch.json') fire(); });
      watcher.on('error', () => {});
      return true;
    } catch { return false; }
  };
  // No .claude yet: look again now and then until there is one.
  const poll = arm() ? null : setInterval(() => { if (arm()) { clearInterval(poll); fire(); } }, 5000);
  return () => { clearTimeout(timer); if (poll) clearInterval(poll); watcher?.close(); };
}

module.exports = { FILE, read, ensure, listening, urlOf, command, line, judge, approve, changed, watch, looseParse };
