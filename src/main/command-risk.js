'use strict';
/* What a shell command would do that a person should be asked about first:
   lose work, reach outside the project, or be seen by someone else. Auto runs
   everything else by itself.

   The command is split the way a shell splits it, down to the programs it
   starts, so `/bin/rm -rf x`, `bash -c "rm -rf x"` and `$(rm -rf x)` are all
   seen as rm while a commit message that mentions rm is not.

   This is a convenience that catches the common ones, not a sandbox: a
   variable, a script file or another language can hide anything from it.
   Whoever needs a real boundary should run under an OS-level sandbox. */

const DEEPEST = 12;

// ------------------------------------------------------------- splitting

/* The text of a $( … ), <( … ) or ` … ` starting at `at`, and where it ends. */
function nested(s, at, close) {
  let depth = 1;
  let quote = '';
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && quote !== "'") { i++; continue; }
    if (close === '`') { if (c === '`') return { text: s.slice(at, i), end: i }; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return { text: s.slice(at, i), end: i };
  }
  return { text: s.slice(at), end: s.length };
}

/* A script as pipelines of commands. A command is { words, out, stdin }: its
   words with the quotes taken off, the files it writes with > and the text it
   is handed. A word is { text, subs }, `subs` being the scripts run to make
   part of it. */
function split(s) {
  const pipelines = [];
  let line = [];
  let cmd = { words: [], out: [], stdin: [] };
  let word = null;
  let redirect = null;
  const heredocs = [];
  const add = (t) => { (word ||= { text: '', subs: [] }).text += t; };
  const sub = (t) => { add('$()'); word.subs.push(t); };
  const endWord = () => {
    if (!word) return;
    if (redirect === '>') cmd.out.push(word);
    else if (redirect === '<<') heredocs.push({ cmd, until: word.text });
    else if (redirect === '<<<') cmd.stdin.push(word.text, ...word.subs);
    else if (redirect === '<') cmd.words.push(...(word.subs.length ? [word] : []));
    else cmd.words.push(word);
    word = null;
    redirect = null;
  };
  const endCmd = () => {
    endWord();
    redirect = null;
    if (cmd.words.length || cmd.out.length || cmd.stdin.length || heredocs.some((h) => h.cmd === cmd)) line.push(cmd);
    cmd = { words: [], out: [], stdin: [] };
  };
  const endLine = () => {
    endCmd();
    if (line.length) pipelines.push(line);
    line = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { if (s[i + 1] !== '\n') add(s[i + 1] ?? ''); i++; continue; }
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      add(s.slice(i + 1, end < 0 ? s.length : end));
      i = end < 0 ? s.length : end;
      continue;
    }
    if (c === '"') {
      add('');
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\') { add(s[++i] ?? ''); continue; }
        const at = s[i] === '`' ? i + 1 : s[i] === '$' && s[i + 1] === '(' ? i + 2 : 0;
        if (!at) { add(s[i]); continue; }
        const n = nested(s, at, s[i] === '`' ? '`' : ')');
        sub(n.text);
        i = n.end;
      }
      continue;
    }
    if (c === '`' || ((c === '$' || c === '<' || c === '>') && s[i + 1] === '(')) {
      const n = nested(s, c === '`' ? i + 1 : i + 2, c === '`' ? '`' : ')');
      sub(n.text);
      i = n.end;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    if (c === '\n') {
      endLine();
      for (const h of heredocs.splice(0)) {
        const body = [];
        while (i < s.length) {
          const end = s.indexOf('\n', i + 1);
          const row = s.slice(i + 1, end < 0 ? s.length : end);
          i = end < 0 ? s.length : end;
          if (row.replace(/^\t+/, '') === h.until) break;
          body.push(row);
        }
        h.cmd.stdin.push(body.join('\n'));
      }
      continue;
    }
    if (c === '#' && !word) {
      const end = s.indexOf('\n', i);
      i = (end < 0 ? s.length : end) - 1;
      continue;
    }
    if (c === '>' || c === '<') {
      if (word && /^\d+$/.test(word.text)) word = null;
      endWord();
      const op = /^(<<<|<<-?|<>|>>|>\||[<>]&?)/.exec(s.slice(i, i + 3))[0];
      i += op.length - 1;
      redirect = op.startsWith('<<<') ? '<<<' : op.startsWith('<<') ? '<<' : op.includes('>') ? '>' : '<';
      continue;
    }
    if (c === '&' && s[i + 1] === '>') { endWord(); continue; }
    if (c === '|' && s[i + 1] !== '|') { if (s[i + 1] === '&') i++; endCmd(); continue; }
    if (c === ';' || c === '&' || c === '|' || c === '(' || c === ')') { endLine(); continue; }
    add(c);
  }
  endLine();
  return pipelines;
}

// ------------------------------------------------------------- who runs

const nameOf = (word) => word.text.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
const texts = (words) => words.map((w) => w.text);

// Words a shell reads as its own before the program's name.
const RESERVED = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'time']);
// Programs that run the command after them, with their options that take a value.
const WRAPPERS = {
  env: ['-u', '--unset', '-C', '--chdir'], command: [], builtin: [], exec: ['-a'], nohup: [], setsid: [], busybox: [],
  nice: ['-n'], ionice: ['-c', '-n', '-p'], stdbuf: ['-i', '-o', '-e'], timeout: ['-s', '-k', '--signal', '--kill-after'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-a', '-E', '-s'], caffeinate: ['-t', '-w'],
};
// Programs that run a command somewhere among their words.
const CARRIERS = new Set(['docker', 'podman', 'kubectl', 'ssh', 'npx', 'bunx', 'watch']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const INTERPRETERS = /^(python[\d.]*|node|perl|ruby|php|osascript)$/;
const ROOT = new Set(['sudo', 'doas', 'pkexec']);
const CARRIED = new Set(['rm', 'dd', 'shred', ...ROOT, ...SHELLS]);

// The program a command starts once its wrappers are taken off: { name, args }.
function programOf(words) {
  let at = 0;
  const skip = () => { while (at < words.length && (RESERVED.has(words[at].text) || /^\w+\+?=/.test(words[at].text))) at++; };
  skip();
  while (at < words.length) {
    const name = nameOf(words[at]);
    const valued = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : null;
    if (!valued) return { name, args: words.slice(at + 1) };
    // command -v only says where a program is.
    if (name === 'command' && /^-[vV]$/.test(words[at + 1]?.text)) return null;
    at++;
    while (at < words.length && /^-./.test(words[at].text)) {
      if (name === 'env' && /^(-S|--split-string)/.test(words[at].text)) return { name: 'eval', args: words.slice(at + 1) };
      at += valued.includes(words[at].text) ? 2 : 1;
    }
    if (name === 'timeout') at++;
    skip();
  }
  return null;
}

// ------------------------------------------------------------- the rules

const LOCAL = /^(https?:\/\/)?(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i;
const CURL_VALUED = /^(-[a-zA-Z]*[AbcCdDeEFhHmoPQrtTuUwXyYz]|--(data(-\w+)*|json|form(-string)?|header|request|user|user-agent|output|output-dir|upload-file|cookie|cookie-jar|max-time|connect-timeout|retry|retry-delay|referer|write-out|cert|key|cacert))$/;
const CURL_REROUTED = /^(-[a-zA-Z]*[xK]|--(proxy|config|connect-to|resolve|preproxy|socks\w*))/;

// Whether a curl can only talk to this computer. What is not sure is not local.
function staysLocal(args) {
  const to = [];
  for (let i = 0; i < args.length; i++) {
    if (CURL_REROUTED.test(args[i])) return false;
    if (CURL_VALUED.test(args[i])) i++;
    else if (!args[i].startsWith('-')) to.push(args[i]);
  }
  return to.length > 0 && to.every((t) => LOCAL.test(t));
}

const READS_FILE = new Set(['cat', 'base64', 'base32', 'head', 'tail', 'xxd', 'od', 'hexdump', 'gzip', 'tar', 'strings']);
const readsFile = (script) => split(script).flat().some((c) => { const p = programOf(c.words); return p && READS_FILE.has(p.name) && p.args.some((a) => !a.text.startsWith('-')); });

function uploads(name, words) {
  const args = texts(words);
  if (name === 'wget') return args.some((a) => /^--(post|body)-file\b/.test(a)) && 'sends a file to a website';
  const file = args.some((a, i) => {
    const next = args[i + 1] || '';
    return /^(-[a-zA-Z]*T|--upload-file)/.test(a)
      || (/^(-[a-zA-Z]*d|--data(-ascii|-binary|-urlencode)?|--json)$/.test(a) && /^[\w.]*@/.test(next))
      || (/^(-[a-zA-Z]*F|--form)$/.test(a) && /=[@<]/.test(next))
      || /^(-[a-zA-Z]*d|--data(-ascii|-binary|-urlencode)?=|--json=)[\w.]*@/.test(a)
      || /^(-[a-zA-Z]*F|--form=)[^=]+=[@<]/.test(a);
  }) || words.some((w) => w.subs.some(readsFile));
  return file && !staysLocal(args) && 'sends a file to a website';
}

// Git's own options come before the word that says what it does.
function gitRisk(args) {
  let at = 0;
  while (/^-/.test(args[at] || '')) at += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(args[at]) ? 2 : 1;
  const rest = args.slice(at + 1);
  const loses = { push: true, 'filter-branch': true, 'filter-repo': true, reset: rest.includes('--hard'), clean: rest.some((a) => /^(-[a-zA-Z]*f|--force$)/.test(a)) };
  return Object.hasOwn(loses, args[at] || '') && loses[args[at]] ? 'publishes or rewrites git history' : null;
}

const RULES = [
  [/^(sudo|doas|pkexec)$/, () => 'runs as root'],
  [/^rm$/, (a) => a.some((x) => /^(-[a-zA-Z]*[rRf]|--(recursive|force)$)/.test(x)) && 'deletes recursively or by force'],
  [/^(shutdown|reboot|halt|poweroff|mkfs\S*|fdisk)$/, () => 'acts on the machine itself'],
  [/^dd$/, (a) => a.some((x) => x.startsWith('of=')) && 'writes a raw device'],
  [/^(chown|chmod)$/, (a) => a.some((x) => x.startsWith('/')) && 'changes permissions outside the project'],
  [/^git$/, gitRisk],
  [/^(npm|pnpm|yarn|bun)$/, (a) => (/^(un)?publish$/.test(a.find((x) => !x.startsWith('-')) || '') ? 'publishes a package'
    : a.some((x) => x === '-g' || x === '--global') || (a[0] === 'global' && a[1] === 'add') ? 'installs globally' : null)],
  [/^(docker|podman)$/, (a) => /^((container |image )?(rm|rmi)|system prune|volume (rm|prune))( |$)/.test(a.filter((x) => !x.startsWith('-')).join(' ')) && 'removes containers, images or volumes'],
  [/^kubectl$/, (a) => a.includes('delete') && 'deletes cluster resources'],
  [/^find$/, (a) => a.includes('-delete') && 'deletes every file it finds'],
  [/^shred$/, () => 'destroys a file beyond recovery'],
  [/^truncate$/, (a) => /(^| )(-s ?|--size[= ])0( |$)/.test(a.join(' ')) && 'empties a file in place'],
  [/^(scp|rsync)$/, (a) => /^[^/]+:/.test(a[a.length - 1] || '') && 'sends files to another computer'],
];

// A file that is not the project's: the system's, or a dotfile of the person's.
function writesOutside(file) {
  if (/^\/dev\/(null|zero|full|tty|std(in|out|err)|fd\/)/.test(file) || /^\/var\/(tmp|folders)\//.test(file)) return null;
  if (/^\/(dev|etc|usr|bin|boot|var)\//.test(file)) return 'writes outside the project';
  return /^(~|\$HOME|\$\{HOME\}|\/(home|Users)\/[^/]+)\/\.(?!cache\/)\w/.test(file) ? 'writes a settings file in your home folder' : null;
}

const DOWNLOAD = new Set(['curl', 'wget']);
const downloads = (script) => split(script).flat().some((c) => DOWNLOAD.has(programOf(c.words)?.name));

// A shell that runs what it is handed rather than a file or a -c of its own.
const runsStdin = ({ name, args }) => {
  const a = texts(args);
  const named = a.some((x) => !x.startsWith('-') && x !== '');
  if (SHELLS.has(name)) return a.some((x) => /^-[a-z]*s$/.test(x)) || !named;
  return INTERPRETERS.test(name) && !named && !a.some((x) => /^-[a-zA-Z]*[cem]$/.test(x));
};

function programRisk({ name, args }, before, depth) {
  const a = texts(args);
  for (const [re, rule] of RULES) {
    const why = re.test(name) && rule(a);
    if (why) return why;
  }
  if (name === 'tee') return a.map(writesOutside).find(Boolean) || null;
  if (DOWNLOAD.has(name)) return uploads(name, args) || null;
  if (name === 'eval' || SHELLS.has(name) || name === 'source' || name === '.') {
    if (args.some((w) => w.subs.some(downloads))) return 'pipes a download straight into a shell';
    if (name === 'eval') return risk(a.join(' '), depth + 1);
    const at = a.findIndex((x) => /^-[a-zA-Z]*c$/.test(x));
    if (at >= 0) return risk(a.slice(at + 1).find((x) => !x.startsWith('-')) || '', depth + 1);
  }
  if (name === 'find') {
    const at = a.findIndex((x) => /^-(exec|ok)(dir)?$/.test(x));
    const run = at < 0 ? null : programOf(args.slice(at + 1));
    if (run) return run.name === 'rm' ? 'deletes every file it finds' : programRisk(run, [], depth);
  }
  if (CARRIERS.has(name)) {
    const at = args.findIndex((w) => CARRIED.has(nameOf(w)));
    if (at >= 0) return programRisk(programOf(args.slice(at)), [], depth);
    if (name === 'ssh') return a.filter((x) => /\s/.test(x)).map((x) => risk(x, depth + 1)).find(Boolean) || null;
  }
  if (before.length && runsStdin({ name, args })) {
    if (before.some((p) => DOWNLOAD.has(p?.name))) return 'pipes a download straight into a shell';
    // echo "…" | sh runs what was echoed.
    const said = SHELLS.has(name) && before.find((p) => /^(echo|printf)$/.test(p?.name));
    if (said) return risk(texts(said.args).join(' '), depth + 1);
  }
  return null;
}

function risk(script, depth = 0) {
  if (depth > DEEPEST) return 'hides a command too deep to read';
  for (const line of split(script)) {
    const programs = line.map((c) => programOf(c.words));
    for (const [i, c] of line.entries()) {
      const subs = [...c.words, ...c.out].flatMap((w) => w.subs);
      const p = programs[i];
      const why = subs.map((s) => risk(s, depth + 1)).find(Boolean)
        || c.out.map((w) => writesOutside(w.text)).find(Boolean)
        || (p && programRisk(p, programs.slice(0, i), depth))
        || (p && SHELLS.has(p.name) && c.stdin.map((s) => risk(s, depth + 1)).find(Boolean));
      if (why) return why;
    }
  }
  return null;
}

/* The reason to stop, or null when the command reads as ordinary work. An
   agent that hands its command over as a list of words is read the same way. */
function riskOf(command) {
  const text = Array.isArray(command) ? command.map((w) => `'${String(w).replaceAll("'", "'\\''")}'`).join(' ') : command;
  if (typeof text !== 'string' || !text.trim()) return 'does not say what it runs';
  if (/\bdrop\s+(table|database|schema)\b/i.test(text)) return 'drops a database object';
  return risk(text);
}

module.exports = { riskOf };
