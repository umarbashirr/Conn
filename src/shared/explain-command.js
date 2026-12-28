'use strict';
/* What a shell command does, in words for someone who has never used one. Fixed
   rules, worked out here from the command alone: no model is asked, and nothing
   the agent says about its own command is read.

   A wrong calm sentence is worse than none. So a rule speaks only for what it
   recognises, down to the options, and everything else is said to be something
   Conn cannot tell. Every step of a chain gets its words, the ones inside
   $( … ), sh -c and sudo too. None of this decides what is allowed: that is
   main/modes.js and main/command-risk.js.

   explainCommand gives [{ text, kinds }]. `kinds` holds what a person should
   notice (KINDS), or 'unknown' where Conn cannot tell. The rules for each
   program are in explain-rules.js. */
const { read, Unreadable, OPEN, COMMA, SHUT } = require('./shell-words');
const S = require('./explain-say');
const { RULES, LOOKS, FILTERS, POWERSHELL, PS_ALIAS, CMD, WINDOWS, filter, tool, download, needs } = require('./explain-rules');

const { KINDS, cannot, step, one, q, some, low, place, thing, reads, writes } = S;

const DEEPEST = 8;
const MOST_STEPS = 60;
const LONGEST = 40_000;

const RUNNERS = { node: 'JavaScript', deno: 'JavaScript', tsx: 'TypeScript', 'ts-node': 'TypeScript', python: 'Python', python2: 'Python', python3: 'Python', py: 'Python', perl: 'Perl', ruby: 'Ruby', php: 'PHP', lua: 'Lua', osascript: 'AppleScript', rscript: 'R', wscript: 'Windows', cscript: 'Windows', mshta: 'Windows' };
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERS = new Set(['powershell', 'pwsh']);
const HELPS = /^(--version|-V|--help|-h|version|help)$/;
const KNOWN_LATER = 'Runs text as a command, and the text is only known then';

// ------------------------------------------------------------- running things

// Text that is itself a command: sh -c, eval, a script from package.json.
function inner(arg, E, x, shell) {
  if (arg.fetched) return [download(arg.fetched)];
  if (arg.open) return [cannot(KNOWN_LATER)];
  return walk(arg.text, { ...E, shell, vars: new Map(), raw: arg.text }, x.depth + 1);
}

// Set before a program, these make it load or run something else.
const STEERS = /^(PATH|LD_\w+|DYLD_\w+|BASH_ENV|ENV|IFS|SHELLOPTS|BASHOPTS|PROMPT_COMMAND|GIT_\w+|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|PERL5\w+|RUBYOPT|RUBYLIB|JAVA_TOOL_OPTIONS|PAGER|EDITOR|VISUAL|BROWSER|SHELL|npm_config_\w+|PIP_\w+|(HTTPS?|ALL)_PROXY)$/i;
const NAMES_ONLY = /^GIT_((AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)|TERMINAL_PROMPT)$/;

/* A variable being set. Most only matter where they are used; a few change what
   every program after them does. */
function assigns(text, E) {
  const [, name, value] = /^([A-Za-z_]\w*)\+?=([^]*)$/.exec(text) || [];
  if (!name) return [];
  E.vars.delete(name);
  if (!STEERS.test(name) || NAMES_ONLY.test(name)) return [];
  // Folders added after the usual ones change nothing that was found before.
  if (name === 'PATH' && /^\$\{?PATH\}?:/.test(value)) return [];
  if (/^(PATH|LD_\w+|DYLD_\w+|IFS|BASH_ENV|ENV)$/i.test(name)) E.steered = true;
  return [cannot(`Sets ${q(name)}, which changes how other programs run`, 'Conn cannot tell what they do after that.')];
}

// Programs that only run another: [their options, the ones with a value, words of their own].
const THROUGH = {
  nohup: ['', ''], setsid: ['-f -w', ''], time: ['-p -v', '-f -o'], nice: ['', '-n'], ionice: ['', '-c -n'], stdbuf: ['', '-i -o -e'], command: ['-p', ''], builtin: ['', ''], exec: ['-c -l', '-a'],
  timeout: ['--foreground --preserve-status -v', '-s -k --signal --kill-after', 1], caffeinate: ['-i -d -s -m -u', '-t'], winpty: ['', ''], env: ['-i -0', '-u'], busybox: ['', ''], start: ['/b /wait /min /max', ''], call: ['', ''],
};
const ADMIN = { sudo: ['-E -H -n -S -k -i -s', '-u -g -p'], doas: ['-n', '-u'], pkexec: ['', '--user'], su: null, runas: null };

// The words after a wrapper's own options, or null when it has one Conn does not know.
function past(args, [known, valued, own = 0]) {
  const ok = known.split(' ');
  const takes = valued.split(' ').filter(Boolean);
  let i = 0;
  while (i < args.length && (/^-./.test(args[i].text) || ok.includes(args[i].text))) {
    const t = args[i].text;
    if (t === '--') { i++; break; }
    if (takes.includes(t)) i += 2;
    else if (ok.includes(t) || takes.some((v) => t.startsWith(v.startsWith('--') ? `${v}=` : v))) i++;
    else return null;
  }
  return args.slice(i + own);
}

const USUAL = /^(\/usr(\/local)?\/s?bin|\/s?bin|\/opt\/homebrew\/bin|[A-Za-z]:\/Windows\/(System32|SysWOW64)(\/WindowsPowerShell\/v1\.0)?|[A-Za-z]:\/Program Files\/(PowerShell\/\d+|Git\/(usr\/)?bin|nodejs))\/(?=[^/]+$)/i;

function program(args, E, x) {
  const [first, ...rest] = args;
  if (!first) return [];
  if (first.open) return [cannot('Runs a program whose name is only known when it runs')];
  let name = E.shell !== 'bash' || E.win ? S.slashes(first.text) : first.text;
  // Only a program where the system keeps its own is the one Conn knows by name.
  name = name.replace(USUAL, '');
  if (E.steered || E.made.has(name)) return [cannot(`Runs ${q(first.text)}, which may have been given another meaning`)];
  const local = /^(\.\/)?node_modules\/\.bin\/([\w-]+)$/.exec(name)?.[2];
  if (local) return [tool(local, rest, E.far ? null : E) || cannot(`Runs ${q(local)}, one of this project’s packages`)];
  if (name.includes('/')) {
    const p = thing({ ...first, text: name }, E);
    return [cannot(`Runs ${p.said.replace(/^the file/, 'the program')}`, S.CANNOT, S.awayKind([p]))];
  }
  // A Windows or a Mac disk finds RM as rm.
  name = name.toLowerCase().replace(/\.(exe|cmd)$/, '');
  if (/\.(bat|ps1)$/.test(name)) return [cannot(`Runs the script ${q(first.text)}`)];

  if (Object.hasOwn(ADMIN, name)) {
    const next = ADMIN[name] && past(rest, ADMIN[name]);
    if (!next?.length) return [cannot('Asks for admin rights over this computer', 'Conn cannot tell what it does with them.', ['admin'])];
    const set = next.findIndex((w) => !/^\w+=/.test(w.text));
    return [step('Runs the next step with admin rights, so it can change anything on this computer', ['admin']),
      ...next.slice(0, Math.max(set, 0)).flatMap((w) => assigns(w.text, E)), ...program(next.slice(Math.max(set, 0)), E, x)];
  }
  if (name === 'env' && !rest.length) return [RULES.printenv()];
  if (name === 'command' && /^-[vV]$/.test(rest[0]?.text)) return [step(LOOKS.which[0](rest.slice(1)))];
  if (Object.hasOwn(THROUGH, name) && (name !== 'start' || E.shell === 'cmd') && (name !== 'timeout' || E.shell === 'bash')) {
    const next = past(rest, THROUGH[name]);
    if (!next) return [cannot(`Runs a program through ${name}`)];
    const cut = name === 'env' ? next.findIndex((w) => !/^\w+=/.test(w.text)) : 0;
    const set = cut < 0 ? next : next.slice(0, cut);
    return [...set.flatMap((w) => assigns(w.text, E)), ...program(next.slice(set.length), E, x)];
  }
  if (name === 'xargs') return everyOne(rest, E, x);
  if (name === 'cmd') {
    const at = rest.findIndex((w) => /^\/[ck]/i.test(w.text));
    if (at < 0) return [cannot('Starts another command window')];
    const said = [{ ...rest[at], text: rest[at].text.slice(2) }, ...rest.slice(at + 1)].filter((w) => w.text);
    return inner({ open: said.some((w) => w.open), text: said.map((w) => (/\s/.test(w.text) && said.length > 1 ? `"${w.text}"` : w.text)).join(' ') }, E, x, 'cmd');
  }
  if (POWERS.has(name)) return power(rest, E, x);
  if (SHELLS.has(name)) return shell(name, rest, E, x);
  if (Object.hasOwn(RUNNERS, name) || /^python[\d.]+$/.test(name)) return runner(name, rest, E, x);

  let made = E.shell === 'bash' ? null : windows(name, rest, E, x);
  if (!made && rest.length === 1 && HELPS.test(rest[0].text) && (Object.hasOwn(RULES, name) || Object.hasOwn(FILTERS, name) || tool(name, [])) && !NO_HELP.test(name)) return [step(`Shows help or the version of ${name}`)];
  if (made) return [...one(made), ...vague(name, rest)];
  if (Object.hasOwn(LOOKS, name)) {
    const [say, bad] = LOOKS[name];
    if (bad && rest.some((w) => bad.test(w.text))) return [cannot(`Runs ${name} with an option Conn does not know`)];
    if (/^(echo|printf|test|\[)$/.test(name)) return [step(say())];
    const files = rest.filter((w) => !w.text.startsWith('-'));
    const l = /^(ls|tree)$/.test(name) ? S.things(files, E, true) : [];
    made = step(say(files, E), S.awayKind(l), S.awayNote(l));
  } else if (Object.hasOwn(FILTERS, name)) {
    const [piped, whole, bad, valued = ''] = FILTERS[name];
    if (bad && rest.some((w) => bad.test(w.text))) return [cannot(`Runs ${name} with an option Conn does not know`)];
    const takes = valued.split(' ');
    const files = rest.filter((w, i) => w.text !== '-' && !/^[-+]./.test(w.text) && !takes.includes(rest[i - 1]?.text));
    made = filter(piped, whole, name === 'jq' ? files.slice(1) : name === 'tr' ? [] : files, E, x);
  } else if (Object.hasOwn(RULES, name)) made = RULES[name](rest, E, x);
  else made = tool(name, rest, E.far ? null : E);
  if (!made && /^mkfs/.test(name)) made = RULES.format();
  if (!made) return [cannot(`Runs ${q(first.text.replace(/^.*[\\/]/, ''))}${/^[a-z][\w-]*$/.test(rest[0]?.text) && !rest[0].open ? ` ${rest[0].text}` : ''}`)];
  return [...one(made), ...vague(name, rest)];
}
// Programs that take -h or help as something other than a question.
const NO_HELP = /^(rm|kill|source|\.|eval|trap|export|exit|shutdown|df|du|ls|free|cat|cd|mkdir|touch|open|grep|type)$/;

function windows(name, a, E, x) {
  if (E.shell === 'cmd') return Object.hasOwn(CMD, name) ? CMD[name](a, E, x) : Object.hasOwn(WINDOWS, name) ? WINDOWS[name](a, E, x) : null;
  const real = PS_ALIAS[name] || name;
  // rd /s /q typed at PowerShell is still meant for cmd.
  if (Object.hasOwn(CMD, name) && a.some((w) => /^\/[a-z]$/i.test(w.text))) return CMD[name](a, E, x);
  if (/^(curl|wget)$/.test(name) && a.some((w) => /^-(Uri|OutFile|Method|Body|UseBasicParsing|InFile|Headers)/i.test(w.text))) return POWERSHELL['invoke-webrequest'](a, E, x);
  if (Object.hasOwn(POWERSHELL, real)) return POWERSHELL[real](a, E, x);
  return Object.hasOwn(WINDOWS, name) ? WINDOWS[name](a, E, x) : null;
}

/* What a sentence leaves out because only running the command would tell. These
   say it themselves, or it does not matter to them. */
const SAYS_SO = /^(export|declare|typeset|readonly|local|read|unset|cd|chdir|sl|set-location|curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|exit|return|source|\.|eval|sleep|kill|echo|write-host|write-output|set|iex|invoke-expression|start-process)$/;
function vague(name, args) {
  if (SAYS_SO.test(name) || (name === 'git' && args.every((w) => !w.open || w.quoted))) return [];
  const open = [...new Set(args.filter((w) => w.open && !w.known).flatMap((w) => [...w.names.map((n) => q(E_NAME(n))), ...(w.ran ? ['the result of another command'] : [])]))];
  return open.length ? [cannot(`Uses ${some(open, 3)}`, `Conn cannot tell what ${open.length > 1 ? 'they stand' : 'that stands'} for.`)] : [];
}
const E_NAME = (n) => (/^[{%]/.test(n) ? n : `$${n}`);

// xargs, which runs a program on all the step before lists.
function everyOne(rest, E, x) {
  const next = past(rest, ['-0 -r -t --null --no-run-if-empty', '-n -P -L -I -d -s']);
  if (!next) return [cannot('Runs a program on everything the step before lists')];
  const at = rest.findIndex((w) => w.text === '-I');
  const run = next.filter((w) => at < 0 || w.text !== rest[at + 1]?.text);
  if (!run.length) return [step('Prints them on one line')];
  return program([...run, { text: 'each', each: ['the things the step before lists'], open: true, known: true, names: [] }], E, { ...x, piped: false });
}

const bareSaid = (arg, E) => thing(arg, E).said.replace(/^the file /, '');

function shell(name, rest, E, x) {
  const at = rest.findIndex((w) => /^-[a-z]*c$/.test(w.text));
  if (at >= 0) {
    if (rest.slice(0, at).some((w) => !/^(-[a-z]+|--login|--norc|--noprofile)$/.test(w.text))) return [cannot(`Runs a ${name} script with settings Conn does not know`)];
    return rest[at + 1] ? inner(rest[at + 1], E, x, 'bash') : [cannot('Starts a shell')];
  }
  const files = rest.filter((w) => !w.text.startsWith('-'));
  if (files.length && !rest.some((w) => /^-[a-z]*s$/.test(w.text))) {
    if (files[0].fetched) return [download(files[0].fetched)];
    if (files[0].ran) return [cannot('Runs what another command gives back, as commands')];
    return [cannot(`Runs the script ${bareSaid(files[0], E)}`)];
  }
  return handed(E, x, (text) => inner({ text }, E, x, 'bash'), 'commands');
}

// A shell or an interpreter with no script of its own runs what comes to it.
function handed(E, x, then, what) {
  if (x.texts.length) return x.texts.every((t) => t.fixed) && then ? x.texts.flatMap((t) => then(t.text)) : [cannot(`Runs ${what} written in this command`)];
  if (x.from) return [download(x.from)];
  if (x.printed !== undefined && then) return then(x.printed);
  if (x.piped || x.fed) return [cannot(`Runs whatever the step before gives it, as ${what}`, 'Conn cannot tell what that is.')];
  return [cannot('Starts a program that waits for commands')];
}

function runner(name, rest, E, x) {
  const lang = RUNNERS[name] || 'Python';
  if (HELPS.test(rest[0]?.text) || (rest.length === 1 && rest[0].text === '-v')) return [step(`Shows help or the version of ${name}`)];
  if (lang === 'Python' && rest[0]?.text === '-m' && rest[1]) {
    const m = rest[1].text;
    if (m === 'pip') return one(RULES.pip(rest.slice(2), E, x));
    if (m === 'venv') return [step(`Creates a separate place for this project’s Python packages${rest[2] ? `, in ${place(rest[2], E).said}` : ''}`)];
    if (m === 'http.server') return [step('Starts a small web server that shows the files in this folder', ['send'], 'Other computers on your network can open it.')];
    if (m === 'unittest') return [tool('pytest', [])];
    return [tool(m, rest.slice(2), E.far ? null : E) || cannot(`Runs the Python tool ${q(m)}`)];
  }
  if (name === 'node' && rest[0]?.text === '--test') return [tool('mocha', [])];
  if (rest.some((w) => /^(-e|-c|-p|-E|-r|--eval|--print|eval)$/.test(w.text)) || (name === 'perl' && rest.some((w) => /^-[a-z]*e$/.test(w.text)))) return [cannot(`Runs ${lang} code written in this command`)];
  const file = rest.find((w) => !w.text.startsWith('-') && !(name === 'deno' && w.text === 'run'));
  if (file) return [cannot(`Runs the ${lang} script ${bareSaid(file, E)}`, S.CANNOT, S.awayKind([thing(file, E)]))];
  return handed(E, x, null, `${lang} code`);
}

function power(rest, E, x) {
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i].text.toLowerCase();
    if (/^-(e|ec|en|enc\w*)$/.test(t)) return [cannot('Runs a command written in code that people cannot read')];
    if (/^-(c|co|com\w*)$/.test(t) || !/^[-/]/.test(t)) {
      if (/\.ps1$/.test(t)) return [cannot(`Runs the script ${bareSaid(rest[i], E)}`)];
      const said = rest.slice(t.startsWith('-') ? i + 1 : i);
      if (said[0]?.text === '-') break;
      return inner({ open: said.some((w) => w.open), text: said.map((w) => w.text).join(' ') }, E, x, 'powershell');
    }
    if (/^-f(i\w*)?$/.test(t)) return [cannot(`Runs the script ${rest[i + 1] ? bareSaid(rest[i + 1], E) : ''}`)];
    if (/^-(nop\w*|noni\w*|nol\w*|noe\w*|sta|mta)$/.test(t)) continue;
    if (/^-(ex\w*|ep|w|wi\w*|v\w*|inp\w*|o\w*)$/.test(t)) { i++; continue; }
    return [cannot('Runs PowerShell with an option Conn does not know')];
  }
  return handed(E, x, (text) => inner({ text }, E, x, 'powershell'), 'commands');
}

// ------------------------------------------------------------- words

const HOME = /^(env:)?(HOME|USERPROFILE)$/i;
const HERE = /^(PWD|CD)$/i;
const VALUE = /^[\w@%+=:./-]*$/;

/* A word as it will be when the command runs. `open` says some of it is only
   known then; `names` and `ran` say why. */
function argOf(word, E, x, steps) {
  const arg = { text: '', open: false, names: [], ran: false, quoted: word.quoted, glob: word.glob };
  const late = (text) => { arg.text += text; arg.open = true; };
  for (const part of word.parts) {
    if (part.lit !== undefined) arg.text += part.lit;
    else if (part.code) arg.code = true;
    else if (part.block !== undefined) { arg.block = part.block; arg.text += '{ … }'; } else if (part.name !== undefined) {
      const { name } = part;
      const known = E.vars.get(name);
      if (known?.text !== undefined) arg.text += known.text;
      else if (known?.each && word.parts.every((p) => p === part || p.lit === '')) { arg.each = known.each; arg.known = true; late(`$${name}`); } else if (HOME.test(name) && E.home && !E.moved) arg.text += E.home;
      else if (HERE.test(name) && E.cwd && !E.moved) arg.text += E.cwd;
      else if (part.sum || /^[?#$!]$/.test(name)) { arg.known = true; late('…'); } else if (E.shell === 'powershell' && /^(true|false|null)$/i.test(name)) { arg.text += name; arg.only = name; } else if (E.item && name === '_') { arg.each = ['the things the step before lists']; arg.known = true; late('each'); } else { arg.names.push(E.shell === 'cmd' ? `%${name}%` : name); late(E.shell === 'cmd' ? `%${name}%` : `$${name}`); }
    } else {
      const given = typeof part.run === 'string' ? read(part.run, E.shell) : part.run;
      const doc = written(given);
      if (doc !== null) { arg.text += doc; continue; }
      const made = follow(given, { ...E, vars: new Map(E.vars) }, x.depth + 1);
      steps.push(...made);
      arg.fetched ||= made.find((s) => s.from)?.from;
      arg.ran = true;
      late('$(…)');
    }
  }
  if (/^~(?=[\\/]|$)/.test(arg.text) && !word.quoted && E.home && !E.moved) arg.text = E.home + arg.text.slice(1);
  return arg;
}

// $(cat <<'EOF' … EOF) is only a way to write text on several lines: that text.
function written([line, more]) {
  const t = !more && line?.pipe.length === 1 ? line.pipe[0] : null;
  if (!t || t.group || t.words.length !== 1 || t.words[0].plain !== 'cat' || t.files.length || t.sets.length || t.texts.length !== 1) return null;
  return t.texts[0].fixed && !t.texts[0].runs.length ? t.texts[0].text : null;
}

// a{b,c} is ab ac. One inside another is left to be said not to be known.
const INSIDE = new RegExp(`^([^${OPEN}]*)${OPEN}([^${OPEN}${SHUT}]*${COMMA}[^${OPEN}${SHUT}]*)${SHUT}([^]*)$`);
const typed = (s) => s.replaceAll(OPEN, '{').replaceAll(COMMA, ',').replaceAll(SHUT, '}');
function braces(arg) {
  const m = INSIDE.exec(arg.text);
  if (m) return m[2].split(COMMA).flatMap((v) => braces({ ...arg, text: m[1] + v + m[3] }));
  if (arg.text.includes(OPEN) && /[\uE001]|\.\./.test(arg.text)) return [{ ...arg, text: typed(arg.text), open: true, names: ['{…}'] }];
  return [{ ...arg, text: typed(arg.text) }];
}

// How often a command names a variable other than to use it.
const mentions = (name, E) => E.raw.match(new RegExp(`(?<![\\w$]|\\$\\{)${name}(?!\\w)`, 'g'))?.length;

/* Lets a later $NAME be read as its value: only a plain one, set once and
   always, that nothing else in the command could change. */
function remember(set, arg, E, x) {
  E.vars.delete(set.name);
  if (HOME.test(set.name) || HERE.test(set.name)) E.moved = true;
  if (set.whole && !arg.open && !x.loose && VALUE.test(arg.text) && mentions(set.name, E) === 1 && !/\b(eval|source|read)\b|(^|[;&|\n])\s*\.\s/.test(E.raw)) E.vars.set(set.name, { text: arg.text });
}

// ------------------------------------------------------------- the walk

function stageOf(t, E, x) {
  const steps = [];
  const sub = () => ({ ...E, vars: new Map(E.vars) });
  if (t.makes) {
    E.made.add(t.makes);
    return [cannot(`Makes a new command named ${q(t.makes)} from the steps after this`, 'Conn cannot tell what that name does from here on.')];
  }
  if (t.each) {
    if (!t.in) return [cannot('Repeats the next steps')];
    const over = t.over.flatMap((w) => braces(argOf(w, E, x, steps)));
    E.vars.delete(t.each);
    if (mentions(t.each, E) === 1 && !over.some((w) => w.open || w.text.startsWith('-'))) E.vars.set(t.each, { each: over.map((w) => (w.glob ? `the files matching ${place(w, E).said}` : place(w, E).said)) });
    return [...steps, step(`Repeats the next steps for each of ${some(over.map((w) => q(w.text)))}`)];
  }
  // Set in front of a program, a variable is only for that program.
  const E1 = t.words.length ? sub() : E;
  for (const set of t.sets) {
    const arg = braces(argOf(set.value, E, x, steps))[0];
    steps.push(...assigns(`${set.name}=${arg.text}`, E1));
    if (!t.words.length) remember(set, arg, E, x);
  }
  if (t.group) steps.push(...follow(t.group, t.own ? sub() : E, x.depth + 1));
  let args = t.words.flatMap((w) => braces(argOf(w, E, x, steps)));
  if (E.shell === 'powershell' && args.length) args = powerWords(args, t, E, x, steps);
  for (const d of t.texts) for (const run of d.runs) steps.push(...follow(typeof run === 'string' ? read(run) : run, sub(), x.depth + 1));

  const said = args[0]?.text.toLowerCase() || '';
  const files = [];
  const texts = [...t.texts];
  let fed = false;
  for (const f of t.files) {
    const arg = braces(argOf(f.word, E, x, steps))[0];
    if (f.op === 'text') texts.push({ text: arg.text, fixed: !arg.open, runs: [] });
    else if (f.op === 'read') { fed = true; if (!arg.ran && !S.NOWHERE.test(arg.text)) files.push(reads([arg], E, 'Reads')); } else files.push(...one(writes(arg, E, { add: f.op === 'add', what: /^(echo|printf|cat|write-output)$/.test(said) ? 'text' : args.length || t.group || x.looped ? 'the result' : null })));
  }
  const made = program(args, E1, { ...x, texts, fed: fed || texts.length > 0 });
  // What it was given for itself alone goes; where it moved to stays.
  if (E1 !== E) { E.cwd = E1.cwd; E.shaky = E1.shaky; E.strict = E1.strict; if (!t.sets.length) { E.steered = E1.steered; E.vars = E1.vars; } }
  // echo text > file only writes the file.
  const only = files.length && made.every((s) => s.phrase) && (/^(echo|printf|write-output)$/.test(said) || (said === 'cat' && args.length === 1));
  return [...steps, ...(only ? [] : made), ...files];
}

// PowerShell's own ways to start a line: a value, a variable, & and a block.
function powerWords(args, t, E, x, steps) {
  const [first] = args;
  const raw = t.words[0];
  const code = () => {
    const urls = E.raw.match(/https?:\/\/[^\s'"()]+/gi) || [];
    const from = urls.length === 1 ? S.site(urls[0]).said : 'the internet';
    if (args.some((w) => /\.Download(String|Data|File)/i.test(w.text))) steps.push({ ...cannot(`Downloads from ${from} with code written in this command`, 'Conn cannot tell what else it does.'), from });
    else steps.push(cannot('Runs code written in this command'));
    return [];
  };
  if (args.some((w) => w.code) || /^\[/.test(first.text)) return code();
  if (raw.parts[0]?.name !== undefined && !raw.quoted) {
    const { name } = raw.parts[0];
    E.vars.delete(name);
    const joined = /^([+*/-]?=)([^]*)$/.exec(raw.parts[1]?.lit || '');
    const apart = !joined && /^[+*/-]?=$/.test(args[1]?.text || '');
    if (!joined && !apart) return args.length > 1 || raw.parts.length > 1 ? code() : [];
    const right = apart ? args.slice(2) : [...(joined[2] || raw.parts.length > 2 ? [{ ...first, text: joined[2], open: raw.parts.length > 2 }] : []), ...args.slice(1)];
    if (/^env:/i.test(name)) steps.push(...assigns(`${name.slice(4).toUpperCase()}=${right[0]?.text || ''}`, E));
    if (!right.length || right[0].quoted || right[0].open || right[0].only || /^[\d.]+$/.test(right[0].text)) return right.length > 1 && !right[0].quoted ? code() : [];
    return right;
  }
  if (first.text === '&' && !raw.quoted) {
    if (args[1]?.block === undefined) return args.slice(1);
    steps.push(...walk(args[1].block, { ...E, raw: args[1].block }, x.depth + 1));
    return [];
  }
  if (first.quoted || first.ran || first.block !== undefined || /^-?[\d.]+$/.test(first.text)) return args.length > 1 ? code() : [];
  return args;
}

// What an echo hands to the next step, word for word, or undefined.
function printedBy(t, E) {
  const doc = E.shell === 'bash' ? written([{ pipe: [t] }]) : null;
  if (doc !== null) return doc;
  if (t.group || t.words.length < 2 || t.files.length || E.shell !== 'bash') return undefined;
  const words = t.words.map((w) => (w.parts.every((p) => p.lit !== undefined) ? typed(w.parts.map((p) => p.lit).join('')) : null));
  if (words[0] !== 'echo' || words.includes(null) || words[1].startsWith('-') || words.some((w) => /[\\{}]/.test(w))) return undefined;
  return words.slice(1).join(' ');
}

// The steps of a list, in order, each pipe's plain ones said in one sentence.
function follow(list, E, depth = 0) {
  if (depth > DEEPEST) return [cannot('Hides commands inside commands, too deep to read')];
  const out = [];
  let looped = false;
  for (const line of list) {
    // Where a cd that may not have worked leaves it, only the && after it knows.
    if (E.shaky && line.link !== '&&') { E.cwd = null; E.shaky = false; }
    const made = [];
    let from;
    let printed;
    line.pipe.forEach((t, i) => {
      const alone = line.pipe.length < 2;
      const scope = alone ? E : { ...E, vars: new Map(E.vars) };
      const now = stageOf(t, scope, { depth, piped: i > 0, texts: [], loose: line.loop || /../.test(line.link) || !alone || line.bg, looped, from, printed });
      from = now.find((s) => s.from)?.from || from;
      printed = printedBy(t, scope);
      made.push(...now);
    });
    looped = line.loop;
    if (/../.test(line.link) || line.loop) E.shaky ||= line.pipe.length < 2 && /^(cd|pushd|popd|chdir|sl|Set-Location)$/i.test(line.pipe[0].words[0]?.plain);
    const steps = oneSentence(made);
    if (line.link === '||') for (const s of steps) { s.text = `If that fails: ${low(s.text)}`; delete s.phrase; }
    if (line.bg && steps.length) { const s = steps[steps.length - 1]; s.text += ' It keeps running in the background.'; delete s.phrase; }
    out.push(...steps);
    if (out.length > MOST_STEPS) return [...out.slice(0, MOST_STEPS), cannot('Does more after this', 'It is too long for Conn to explain.')];
  }
  return oneSentence(out);
}

// Said in one go while it is still a short read.
const SHORT = 130;
function oneSentence(steps) {
  const out = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last?.phrase && s.phrase && !last.quiet && !s.quiet && last.phrase.length + s.phrase.length < SHORT) {
      last.phrase = `${last.phrase}, then ${low(s.phrase)}`;
      last.text = `${last.phrase}.`;
      last.from ||= s.from;
    } else out.push({ ...s });
  }
  return out;
}

// A command no reader could take apart: only the words that stand out in it.
const LOUD = /(?<![\w./-])(rm|rmdir|del|rd|erase|Remove-Item|sudo|doas|runas|dd|mkfs|shred|curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|iex|Invoke-Expression|eval|ssh|scp|nc|git push|git reset|git clean|chmod|chown|kill|pkill|shutdown|reboot|format)(?![\w-])/gi;
function lost(text) {
  const loud = [...new Set(text.match(LOUD) || [])];
  return cannot(`Runs commands Conn could not read${loud.length ? `, with ${some(loud)} among them` : ''}`, 'Conn cannot tell what they do.');
}

function walk(text, E, depth) {
  if (depth > DEEPEST) return [cannot('Hides commands inside commands, too deep to read')];
  try {
    return follow(read(text, E.shell), E, depth);
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e;
    return [lost(text)];
  }
}

needs({ inner, program, walk, assigns });

/* What is around a request, as the rules want it. `stat`, `scripts` and
   `remote` look things up, and may be left out. */
function around(where = {}) {
  const win = !!where.win;
  const tidy = (p) => (p ? (win ? S.slashes(p) : p).replace(/(.)\/$/, '$1') : null);
  const cwd = tidy(where.cwd);
  return {
    shell: where.shell || 'bash', win, cwd, project: tidy(where.project) || cwd, home: tidy(where.home), far: null, vars: new Map(), made: new Set(), fresh: new Set(), raw: '',
    knows: !!where.stat, stat: where.stat || (() => null), scripts: where.scripts || (() => null), remote: where.remote || (() => null),
  };
}

/**
 * @param {unknown} command The command, as text or as a list of words.
 * @param {{ shell?: 'bash'|'powershell'|'cmd', cwd?: string|null, project?: string|null, home?: string|null, win?: boolean,
 *   stat?: (p: string) => 'file'|'dir'|null, scripts?: (dir: string) => object|null, remote?: (dir: string, name: string) => string|null }} [where]
 *   What is around it.
 * @returns {{ text: string, kinds: string[] }[]}
 */
function explainCommand(command, where = {}) {
  const nothing = [cannot('Runs a command the agent did not name', 'Conn cannot tell what it is.')];
  const E = around(where);
  const list = Array.isArray(command);
  const text = list ? command.join(' ') : command;
  if (typeof text !== 'string' || !text.trim()) return nothing;
  if (text.length > LONGEST) return [cannot('Runs a very long command', 'It is too long for Conn to explain.')];
  let steps;
  try {
    E.raw = text;
    steps = list ? program(command.map((w) => ({ text: String(w), open: false, names: [], quoted: true })), E, { depth: 0, texts: [] }) : walk(text, E, 0);
  } catch {
    // A mistake in a rule must never read as nothing to worry about.
    steps = [lost(text)];
  }
  // Moving into a folder of the project is said by the names after it.
  // The download a shell then runs is one thing, said once.
  const ran = steps.filter((s) => s.kinds.includes('download')).map((s) => s.from);
  const loud = steps.filter((s) => !s.quiet && !(s.phrase && s.from && ran.includes(s.from)));
  const seen = new Set();
  const out = (loud.length ? loud : steps).map((s) => ({ text: s.text, kinds: [...new Set(s.kinds)] })).filter((s) => !seen.has(s.text) && seen.add(s.text));
  return out.length ? out : [{ text: 'Changes nothing by itself.', kinds: [] }];
}

module.exports = { KINDS, around, explainCommand };
