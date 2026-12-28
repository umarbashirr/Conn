'use strict';
/* What each program does, for explain-command.js. A rule is given the words
   after the program's name, what is around the command (E) and where in the
   command it stands (x). It answers with a step, several, [] for one nobody
   needs told about, or null when it is not sure, and null is said to be
   something Conn cannot tell. An option a rule does not know is reason enough. */
const S = require('./explain-say');

const { CANNOT, FOREVER, q, clean, clip, and, some, up, step, cannot, one, place, kindOf, thing, things, awayKind, awayNote, names, deletes, reads, writes, carries, unpacks, site, installs } = S;

// Running text or a program is the walk's business, which needs these rules first.
let inner;
let program;
let walk;
let assigns;
const needs = (w) => { ({ inner, program, walk, assigns } = w); };

const bare = (a) => a.filter((w) => !w.text.startsWith('-')).map((w) => w.text);
const qs = (list) => some(list.map((n) => q(n)));
const plain = (a) => a.filter((w) => !w.text.startsWith('-'));
const download = (from) => ({ from, text: `Downloads code from ${from} and runs it straight away. Conn cannot see what that code does.`, kinds: ['download', 'unknown'] });
const LOST_WORK = 'Unsaved work in it can be lost.';
const NOT_HERE = 'It goes outside this project.';

/* Sorts a program's words. `valued` options take the next one. Null when an
   option is not one of `known`. */
function options(args, known, valued = '') {
  const has = new Set();
  const values = {};
  const rest = [];
  const takes = new Set(valued.split(' ').filter(Boolean));
  const ok = new Set([...known.split(' ').filter(Boolean), ...takes]);
  for (let i = 0; i < args.length; i++) {
    const { text } = args[i];
    if (text === '--') { rest.push(...args.slice(i + 1)); break; }
    if (!/^-./.test(text)) { rest.push(args[i]); continue; }
    const [, long, value] = /^(--[\w-]+)=([^]*)$/.exec(text) || [];
    const name = long || text;
    if (ok.has(name)) {
      has.add(name);
      if (long) values[name] = { ...args[i], text: value };
      else if (takes.has(name)) { values[name] = args[++i]; if (!values[name]) return null; }
      continue;
    }
    if (text.startsWith('--')) return null;
    // -rf is -r -f, and the last may carry its value: -n5.
    for (let j = 1; j < text.length; j++) {
      const letter = `-${text[j]}`;
      if (!ok.has(letter)) return null;
      has.add(letter);
      if (!takes.has(letter)) continue;
      values[letter] = j + 1 < text.length ? { ...args[i], text: text.slice(j + 1) } : args[++i];
      if (!values[letter]) return null;
      break;
    }
  }
  return { has: (...n) => n.some((o) => has.has(o)), get: (...n) => n.map((o) => values[o]).find(Boolean), rest };
}

// ------------------------------------------------------------- programs that only look

const lists = (o, E) => `Lists the files${o.length ? ` in ${names(things(o, E, true))}` : ''}`;
const finds = (o) => `Finds where ${qs(o.map((w) => w.text))} is installed`;
// [what it says, options that make it do more].
const LOOKS = {
  ls: [lists], tree: [lists, /^(-o|--output)/],
  pwd: [() => 'Shows which folder it is in'], whoami: [() => 'Shows your user name'], id: [() => 'Shows your user name and groups'], groups: [() => 'Shows your user groups'],
  uname: [() => 'Shows which system this computer runs'], uptime: [() => 'Shows how long the computer has been on'], nproc: [() => 'Shows how many processors there are'],
  df: [() => 'Shows how full the disks are'], free: [() => 'Shows how much memory is in use'], ps: [() => 'Lists the programs that are running'],
  lsof: [() => 'Lists which programs have files or connections open'], ss: [() => 'Lists open network connections', /^(-K|--kill)/], netstat: [() => 'Lists open network connections'],
  which: [finds], whereis: [finds], type: [finds], sw_vers: [() => 'Shows the macOS version'], lscpu: [() => 'Shows the processor type'],
  basename: [() => 'Works out a file name'], dirname: [() => 'Works out a folder name'], realpath: [() => 'Works out a full file name'], readlink: [() => 'Works out where a link points'],
  sleep: [(o) => `Waits ${/^\d+(\.\d+)?$/.test(o[0]?.text) ? `${o[0].text} second${o[0].text === '1' ? '' : 's'}` : 'a while'}`], seq: [() => 'Counts'],
  test: [() => 'Checks a condition'], '[': [() => 'Checks a condition'], echo: [() => 'Prints text'], printf: [() => 'Prints text', /^-v/],
};
/* Programs that show files, or change text on its way through a pipe: [what
   they do to it, what they show of a file, options that do more, options with
   a value]. */
const FILTERS = {
  cat: ['', ''], bat: ['', '', /^--?(pager|map|config|cache|diff)/], tac: ['turns the lines round', ''], nl: ['numbers the lines', ''], more: ['', ''], less: ['', '', /^(-[oOkK]|--(log|LOG|lesskey))|^\+/],
  head: ['keeps the first lines', 'the start of', null, '-n -c'], tail: ['keeps the last lines', 'the end of', null, '-n -c'], wc: ['counts them', 'the number of lines or words in', /^--files0/], cut: ['picks out part of each line', 'part of', null, '-d -f -c -b'], tr: ['swaps characters', ''],
  column: ['lines them up in columns', '', null, '-s -c'], fold: ['wraps the lines', '', null, '-w'], rev: ['turns each line round', ''], paste: ['joins the lines', '', null, '-d'], comm: ['compares them', 'the differences between'],
  xxd: ['shows it as raw bytes', 'the raw bytes of', /^-(r|[a-z]*r$)/, '-l -s -c'], od: ['shows it as raw bytes', 'the raw bytes of', null, '-A -t -N -j'], hexdump: ['shows it as raw bytes', 'the raw bytes of', null, '-n -s'], strings: ['picks out the readable text', 'the readable text in', null, '-n'],
  base64: ['converts it to or from base64', 'the contents, converted to or from base64, of', /^(-o|--output)/, '-w'], md5sum: ['works out a checksum', 'the checksum of'], sha256sum: ['works out a checksum', 'the checksum of'], shasum: ['works out a checksum', 'the checksum of', null, '-a'],
  diff: ['compares them', 'the differences between'], cmp: ['compares them', 'the differences between'], file: ['', 'the type of', /^(-C|--compile|-m|--magic|-f|-z|-Z)/], stat: ['', 'the size and dates of', null, '-c -f'], du: ['', 'the space used by', null, '-d'],
  jq: ['picks out parts of it', 'parts of', /^(-f|--from-file|-L)/],
};

function filter(piped, whole, files, E, x) {
  if (files.length) return reads(files, E, whole ? `Shows ${whole}` : undefined);
  if (x.piped || x.fed) return piped ? step(up(piped)) : [];
  return whole ? step(`Shows ${whole} the files here`) : step('Waits for text');
}

function searches(a, E, x, tree = false) {
  const o = options(a, '-r -R -n -i -v -l -L -c -o -w -x -E -F -G -P -H -h -s -q -a -I -z -U -u -S --recursive --line-number --ignore-case --color --hidden --no-ignore --files --files-with-matches --count --only-matching --no-heading --invert-match --word-regexp --fixed-strings --quiet --multiline --smart-case --no-filename --with-filename',
    '-A -B -C -m -e -g -t -T -d --include --exclude --exclude-dir --glob --type --max-count --max-depth --context --regexp');
  if (!o) return cannot('Searches for text', 'It has an option Conn does not know, so Conn cannot tell what else it does.');
  if (o.has('--files')) return step('Lists the files');
  const rest = [...o.rest];
  const what = o.get('-e', '--regexp') || rest.shift();
  if (!what) return null;
  if (!rest.length && x.piped) return step(`${o.has('-v', '--invert-match') ? 'Drops' : 'Keeps only'} the lines with ${q(what.text, 40)}`);
  const l = things(rest, E);
  return step(`Searches ${l.length ? names(l) : tree || o.has('-r', '-R', '--recursive') ? 'the files here' : 'text'} for ${q(what.text, 40)}`, awayKind(l), awayNote(l));
}

const FIND_WORDS = /^(-(not|a|o|and|or|print0?|empty|prune|L|H|P|follow|xdev|ls|quit|true|false|depth)|[()!])$/;
const FIND_VALUED = /^-(i?name|i?path|i?regex|type|size|mtime|mmin|newer|maxdepth|mindepth|perm|user|group|amin|atime|ctime|cmin|regextype)$/;
function find(a, E, x) {
  const at = a.findIndex((w) => /^[-(!]/.test(w.text));
  const l = things(at < 0 ? a : a.slice(0, at), E, true);
  const rules = at < 0 ? [] : a.slice(at);
  const where = l.length ? ` in ${names(l)}` : '';
  const name = rules.find((w, i) => /^-i?(name|path|regex)$/.test(rules[i - 1]?.text));
  const steps = [step(`Looks for files${name ? ` matching ${q(name.text)}` : ''}${where}`, awayKind(l), awayNote(l))];
  for (let i = 0; i < rules.length; i++) {
    const t = rules[i].text;
    if (t === '-delete' && l.some((p) => p.adrift)) steps[0] = cannot(`Deletes every file and folder${name ? ` matching ${q(name.text)}` : ' it finds'}`, 'Conn cannot tell which folder it will be in.', ['delete']);
    else if (t === '-delete') steps[0] = step(`Deletes every file and folder${name ? ` matching ${q(name.text)}` : ' it finds'}${where}`, ['delete', ...awayKind(l)], awayNote(l), FOREVER);
    else if (/^-(exec|execdir|ok|okdir)$/.test(t)) {
      const end = rules.findIndex((w, j) => j > i && /^[;+]$/.test(w.text));
      const said = rules.slice(i + 1, end < 0 ? rules.length : end);
      const run = said.filter((w) => w.text !== '{}');
      const each = { text: 'each', each: ['the files it finds'], open: true, known: true, names: [] };
      steps.push(...program(run.length < said.length ? [...run, each] : run, { ...E }, { ...x, piped: false }));
      if (end < 0) return steps;
      i = end;
    } else if (FIND_VALUED.test(t)) i++;
    else if (!FIND_WORDS.test(t)) return [...steps, cannot('Does something more with what it finds', 'Conn cannot tell what.')];
  }
  return steps;
}

// The plain sed rules. The others can run commands and write files.
const SED = /^\s*((\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?)?\s*([pdq=]|s([^\w\s\\])(?:(?!\6)[^\\]|\\.)*\6(?:(?!\6)[^\\]|\\.)*\6[gpiI0-9]*)?\s*$/;
function sed(a, E, x) {
  const o = options(a.map((w) => (/^-i[^nrEsz]/.test(w.text) ? { ...w, text: '-i' } : w)), '-n -r -E -i -s -z -u --quiet --silent --regexp-extended --in-place', '-e --expression');
  if (!o) return cannot('Changes text by a rule', 'Conn cannot tell how, or whether it changes files.');
  const rest = [...o.rest];
  // On a Mac the ending for a backup is a word of its own: sed -i '' …
  if (o.has('-i') && rest[0]?.text === '') rest.shift();
  const rule = o.get('-e', '--expression') || rest.shift();
  if (!rule) return null;
  const known = !rule.open && [rule.text, ...rule.text.split(/[;\n]/)].some((r, i, all) => (i ? all.slice(1).every((p) => SED.test(p)) : SED.test(r)));
  const odd = known ? [] : [cannot('Uses a rule for changing text that Conn does not read', 'Conn cannot tell what else the rule does.')];
  if (!o.has('-i', '--in-place')) return [...(known ? one(filter('changes or picks out lines', 'lines picked out of', rest, E, x)) : []), ...odd];
  const l = things(rest, E);
  return [step(`Changes text inside ${names(l)}`, ['overwrite', ...awayKind(l)], awayNote(l)), ...odd];
}

// ------------------------------------------------------------- the network

const CURL_KNOWN = '-s -S -L -f -i -I -v -k -g -N -O -J -# -4 -6 -G --silent --show-error --location --fail --include --head --verbose --insecure --compressed --remote-name --progress-bar --no-buffer --get --http1.1 --http2 --fail-with-body';
const CURL_VALUED = '-H -A -e -m -w -X -o -d -F -T -u -b -c --header --user-agent --referer --max-time --connect-timeout --retry --retry-delay --write-out --request --output --data --data-raw --data-binary --data-urlencode --data-ascii --json --form --form-string --upload-file --user --cookie --cookie-jar --url';
const LATE = 'something that is only known when it runs';
// The file a download is saved as when only its address names it.
const last = (w) => ({ ...w, text: w.text.replace(/[?#].*$/, '').replace(/^\w+:\/\/[^/]*\/?/, '').split('/').pop() || 'index.html' });
const saves = (w, E) => one(writes(w, E, { what: 'the download' }));

function curl(a, E, x) {
  const o = options(a, CURL_KNOWN, CURL_VALUED);
  if (!o) return cannot('Contacts a website', 'It has an option Conn does not know, so Conn cannot tell what is sent or saved.', ['send']);
  const to = [...(o.get('--url') ? [o.get('--url')] : []), ...o.rest];
  if (!to.length) return null;
  const sites = to.map((w) => site(w.text));
  if (sites.some((s) => s.file)) return reads(to.map((w) => ({ ...w, text: w.text.replace(/^file:\/\//i, '') })), E);
  const where = and([...new Set(sites.map((s) => s.said))]);
  const local = sites.every((s, i) => s.local && !to[i].open);
  const kinds = local ? [] : ['send'];
  // Every body and header, by hand: an option may come more than once.
  const all = (re) => a.flatMap((w, i) => { const m = re.exec(w.text); return m ? [{ how: m[1], w: m[2] !== undefined && m[2] !== '' ? { ...w, text: m[2] } : a[i + 1] }] : []; }).filter((b) => b.w);
  const bodies = [...all(/^-[a-zA-Z#]*?([dFT])([^]*)$/), ...all(/^--(data(?:-raw|-binary|-urlencode|-ascii)?|json|form(?:-string)?|upload-file)(?:=([^]*))?$/)];
  const files = bodies.flatMap(({ how, w }) => {
    if (/^(T|upload-file)$/.test(how)) return [w];
    if (/^(data-raw|form-string)$/.test(how)) return [];
    const m = /^(F|form)$/.test(how) ? /^[^=]*=[@<]([^;]+)/.exec(w.text) : /^[\w.]*@([^]+)/.exec(w.text);
    return m ? [{ ...w, text: m[1] }] : [];
  });
  const real = files.filter((w) => !/^[-.]$/.test(w.text));
  const headers = [...all(/^-[a-zA-Z]*?(H)([^]*)$/), ...all(/^--(header)(?:=([^]*))?$/)].map((b) => b.w);
  const method = o.get('-X', '--request')?.text.toUpperCase();
  const l = things(real, E);
  let first;
  if (real.length) first = step(`Sends ${names(l)} to ${where}`, [...kinds, ...awayKind(l)], awayNote(l));
  else if (bodies.length) first = step(`Sends data to ${where}`, kinds, files.length > 0 && 'The data comes from the step before.');
  else if (method === 'DELETE') first = step(`Asks ${where} to delete something`, [...kinds, 'delete']);
  else if (method && !/^(GET|HEAD)$/.test(method)) first = step(`Asks ${where} to change something (${q(method)})`, kinds);
  else if (a.some((w) => w.open) && !local) first = cannot(`Contacts ${where} and sends it ${LATE}`, 'Conn cannot tell what is sent.', kinds);
  else first = step(o.has('-I', '--head') ? `Checks whether ${where} answers` : `Downloads from ${where}`);
  if (!local) first.from = where;
  const steps = [first];
  if (!local && (o.get('-u', '--user', '-b', '--cookie') || headers.some((h) => /^\s*(authorization|cookie|[\w-]*(key|token))\s*:/i.test(h.text)))) steps.push(step(`Signs in to ${where} with a password or key`, ['send']));
  const out = o.get('-o', '--output');
  if (out && out.text !== '-') steps.push(...saves(out, E));
  if (!out && o.has('-O', '--remote-name')) steps.push(...to.flatMap((w) => saves(last(w), E)));
  const jar = o.get('-c', '--cookie-jar');
  if (jar) steps.push(...one(writes(jar, E, { what: 'the site’s cookies' })));
  return steps;
}

function wget(a, E) {
  const o = options(a, '-q -c -N -nv -nc --quiet --continue --no-verbose --show-progress --spider --no-check-certificate --content-disposition', '-O -P -T -t -U --output-document --directory-prefix --timeout --tries --user-agent');
  if (!o?.rest.length) return cannot('Contacts a website', 'Conn cannot tell what is sent or saved.', ['send']);
  const where = and([...new Set(o.rest.map((w) => site(w.text).said))]);
  const first = o.rest.some((w) => w.open) ? cannot(`Contacts ${where} and sends it ${LATE}`, 'Conn cannot tell what is sent.', ['send']) : step(`Downloads from ${where}`);
  if (!o.rest.every((w) => site(w.text).local)) first.from = where;
  const out = o.get('-O', '--output-document');
  if (out?.text === '-' || o.has('--spider')) return first;
  const dir = o.get('-P', '--directory-prefix');
  return [first, ...(out ? saves(out, E) : o.rest.flatMap((w) => saves({ ...last(w), text: `${dir ? `${dir.text}/` : ''}${last(w).text}` }, E)))];
}

function ssh(a, E, x) {
  const at = a.findIndex((w, i) => !w.text.startsWith('-') && !/^-[a-zA-Z]*[ipoJLRDlF]$/.test(a[i - 1]?.text || ''));
  const o = at < 0 ? null : options(a.slice(0, at), '-t -T -v -q -A -N -f -4 -6 -n', '-i -p -l');
  if (!o) return cannot('Connects to another computer', 'Conn cannot tell what it does there.', ['send']);
  const host = q(a[at].text.replace(/^.*@/, ''));
  const said = a.slice(at + 1);
  if (!said.length) return step(`Connects to the computer ${host}`, ['send'], 'What is typed there runs on that computer.');
  return [step(`Connects to the computer ${host} and runs the next steps there`, ['send']),
    ...inner({ open: said.some((w) => w.open), text: said.map((w) => w.text).join(' ') }, { ...E, far: host, cwd: null, home: null }, x, 'bash')];
}

function copiesFar(a, E, known, valued) {
  const o = options(a, known, valued);
  if (!o || o.rest.length < 2) return cannot('Copies files, possibly to or from another computer', 'Conn cannot tell which.', ['send']);
  const far = (w) => /^([^/\\:]{2,}:|rsync:\/\/)/.test(w.text);
  const host = (w) => q(w.text.replace(/^rsync:\/\//, '').replace(/^[^@:/]*@/, '').split(/[:/]/)[0]);
  const to = o.rest[o.rest.length - 1];
  const from = o.rest.slice(0, -1);
  const l = things(from, E, true);
  const first = far(to) ? step(`Sends ${names(l)} to the computer ${host(to)}`, ['send', ...awayKind(l)], awayNote(l))
    : from.some(far) ? step(`Copies files from the computer ${host(from.find(far))} to ${place(to, E).said}`, ['overwrite', ...awayKind([place(to, E)])], 'Files with the same names are replaced.')
      : carries('Copies', o.rest, E);
  return [first, ...(o.has('--delete', '--delete-after', '--delete-excluded') && !o.has('-n', '--dry-run') ? [step('Deletes files at the other end that are not in the copy', ['delete'], FOREVER)] : [])];
}
const connects = () => cannot('Opens a network connection', 'Conn cannot tell what is sent or received.', ['send']);

// ------------------------------------------------------------- git and GitHub

const HOSTS = [[/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)gitlab\.com$/, 'GitLab'], [/(^|\.)bitbucket\.org$/, 'Bitbucket']];
function remote(name, E) {
  const url = name && /[:/]/.test(name) ? name : E.cwd && E.remote(E.cwd, name || 'origin');
  if (!url) return name && name !== 'origin' ? `${q(name)}, an online copy of this project` : 'the online copy of this project';
  if (/^[./~]|^[A-Za-z]:[\\/]/.test(url)) return thing({ text: url }, E, true).said;
  const host = (/^(?:\w+:\/\/)?(?:[^@/]*@)?([^:/]+)/.exec(url)?.[1] || '').toLowerCase();
  return HOSTS.find(([re]) => re.test(host))?.[1] || q(host);
}

const HARMLESS_C = /^(user\.(name|email)|color\.\w+|core\.(quotepath|autocrlf)|commit\.gpgsign|advice\.\w+|init\.defaultBranch)=/i;
function git(a, E, x) {
  const scope = { ...E };
  const moved = [];
  let at = 0;
  for (; /^-/.test(a[at]?.text || ''); at++) {
    const t = a[at].text;
    if (t === '--version') return step('Shows which version of git is installed');
    if (/^(--no-pager|--no-optional-locks|-P)$/.test(t)) continue;
    if (t === '-C' && a[at + 1]) moved.push(...one(RULES.cd([a[++at]], scope, { ...x, loose: false })).filter((s) => !s.quiet));
    else if (t === '-c' && HARMLESS_C.test(a[at + 1]?.text || '')) at++;
    else return cannot('Runs git with settings Conn does not know');
  }
  const verb = a[at];
  if (!verb) return step('Shows help for git');
  if (verb.open) return cannot('Runs a git command that is only known when it runs');
  return [...moved, ...one(gitVerb(verb.text, a.slice(at + 1), scope) || cannot(`Runs git ${q(verb.text)}`))];
}

const GIT_LOOKS = { diff: 'Shows what has changed in the files', show: 'Shows a commit', log: 'Shows the list of commits', blame: 'Shows who last changed each line', shortlog: 'Shows who made the commits', reflog: 'Shows what git did lately' };
function gitVerb(verb, a, E) {
  const t = a.map((w) => w.text);
  const cut = t.indexOf('--');
  const mine = plain(cut < 0 ? a : a.slice(0, cut));
  const said = mine.map((w) => w.text);
  const files = cut < 0 ? [] : a.slice(cut + 1);
  const has = (...n) => t.some((w) => n.includes(w));
  const short = (letter) => t.some((w) => new RegExp(`^-[a-zA-Z]*${letter}`).test(w));
  const lost = 'Changes you have not committed are lost.';
  switch (verb) {
    case 'status': return step('Shows which files have changed');
    case 'diff': case 'show': case 'log': case 'blame': case 'shortlog': case 'reflog':
      if (t.some((w) => /^(--output|--ext-diff|--textconv)/.test(w))) return null;
      return verb === 'reflog' && /^(expire|delete)$/.test(said[0]) ? step('Deletes git’s record of earlier commits', ['history', 'delete'], FOREVER) : step(GIT_LOOKS[verb]);
    case 'rev-parse': case 'ls-files': case 'ls-tree': case 'describe': case 'merge-base': case 'rev-list': case 'name-rev': case 'show-ref': case 'for-each-ref': case 'check-ignore': case 'count-objects': case 'cat-file':
      return has('--textconv', '--filters') ? null : step('Looks something up in this project’s git history');
    case 'grep': return t.some((w) => /^(-O|--open-files)/.test(w)) ? null : step('Searches this project’s files');
    case 'add': return step(has('-A', '--all', '.', '-u') ? 'Marks all changed files to go into the next commit' : `Marks ${names(things([...mine, ...files], E)) || 'files'} to go into the next commit`);
    case 'commit': {
      const at = t.findIndex((w) => /^(-[a-zA-Z]*m|--message)$/.test(w));
      const eq = a.find((w) => w.text.startsWith('--message='));
      const message = eq ? { ...eq, text: eq.text.slice(10) } : at >= 0 ? a[at + 1] : null;
      const text = message && !message.open ? `, with the message “${clip(clean(message.text.trim().split('\n')[0]))}”` : '';
      return has('--amend') ? step(`Replaces your last commit with a new one${text}`, ['history'], 'The old version of that commit is dropped.') : step(`Saves the changes as a commit on this computer${text}`);
    }
    case 'push': {
      const to = remote(said[0], E);
      const refs = said.slice(1);
      if (a.some((w) => w.open)) return cannot(`Sends commits to ${to}`, 'Conn cannot tell which, or whether they replace what is there.', ['send']);
      if (has('--dry-run', '-n')) return step(`Checks what would be sent to ${to}, without sending it`);
      if (has('--delete', '-d') || refs.some((n) => n.startsWith(':'))) return step(`Deletes ${qs(refs.map((n) => n.replace(/^:/, ''))) || 'a branch'} from ${to}`, ['delete', 'send'], 'Others lose it too.');
      if (has('--mirror', '--prune')) return step(`Makes ${to} match this computer, and deletes what is only there`, ['delete', 'send', 'history'], 'Others lose it too.');
      if (t.some((w) => /^(--force|-[a-z]*f)/.test(w)) || refs.some((n) => n.startsWith('+'))) return step(`Sends your commits to ${to} and replaces the ones there`, ['send', 'history'], 'Work that others sent there can be lost.');
      return step(`Sends your commits to ${to}, where others can see them`, ['send']);
    }
    case 'fetch': case 'pull': case 'clone': case 'ls-remote': {
      if (t.some((w) => /^(--upload-pack|-u$|-c$|--config|--template)/.test(w))) return null;
      if (verb === 'fetch') return step(`Gets new commits from ${remote(said[0], E)}, without changing your files`);
      if (verb === 'ls-remote') return step(`Lists what is on ${remote(said[0], E)}`);
      if (verb === 'pull') return has('--rebase', '-r') ? step(`Gets new commits from ${remote(said[0], E)} and puts yours on top of them`, ['history']) : step(`Gets new commits from ${remote(said[0], E)} and puts them into your files`);
      const dir = mine[1] && place(mine[1], E);
      return mine[0] ? step(`Downloads the project ${q(said[0])} into ${dir ? dir.said : 'a new folder'}`, awayKind(dir ? [dir] : [])) : null;
    }
    case 'branch':
      if (has('-D', '-d', '--delete')) return step(`Deletes the branch ${qs(said)} on this computer`, ['delete'], has('-D') && 'Commits that are only on it can be lost.');
      if (has('-f', '--force', '-M', '-C')) return step('Moves a branch, replacing where it pointed', ['history'], 'Commits that were only on it can be lost.');
      if (has('-m', '--move')) return step('Renames a branch');
      return said.length && t.every((w) => !w.startsWith('-')) ? step(`Creates the branch ${q(said[0])}`) : step('Lists the branches');
    case 'switch': case 'checkout': {
      const to = q(said[0] || '');
      if (has('-f', '--force', '--discard-changes', '-B', '-C')) return step(`Switches to ${to} by force`, ['overwrite'], lost);
      if (has('-b', '-c', '--create')) return step(`Creates the branch ${to} and switches to it`);
      const back = files.length ? files : mine.length > 1 ? mine.slice(1) : mine[0] && (said[0] === '.' || kindOf(place(mine[0], E), E)) ? mine : [];
      if (back.length) return step(`Puts ${names(things(back, E))} back to an earlier version`, ['overwrite'], lost);
      return said.length ? step(`Switches to ${to}`) : null;
    }
    case 'restore': return has('--staged', '-S') && !has('--worktree', '-W') ? step('Takes files out of the next commit, without changing them') : step(`Puts ${names(things([...mine, ...files], E))} back to an earlier version`, ['overwrite'], lost);
    case 'reset':
      if (has('--hard')) return step(`Throws away changes and goes back to ${said[0] ? `the commit ${q(said[0])}` : 'the last commit'}`, ['overwrite', 'history'], lost);
      return /[~^]|^[0-9a-f]{7,40}$/.test(said[0]) ? step(`Takes your branch back to the commit ${q(said[0])}, keeping the files as they are`, ['history']) : step('Takes files out of the next commit, without changing them');
    case 'clean': return short('n') || has('--dry-run') ? step('Lists the files git does not track') : step(`Deletes every ${short('d') ? 'file and folder' : 'file'} git does not track${short('[xX]') ? ', and the ignored ones, such as settings and installed packages' : ''}`, ['delete'], FOREVER);
    case 'stash':
      if (/^(list|show)$/.test(said[0])) return step('Lists the changes you have set aside');
      if (/^(drop|clear)$/.test(said[0])) return step(`Deletes ${said[0] === 'clear' ? 'all the changes' : 'changes'} you have set aside`, ['delete'], FOREVER);
      return /^(pop|apply)$/.test(said[0]) ? step('Puts back changes that were set aside') : step('Sets your uncommitted changes aside, out of the files');
    case 'merge': return has('--abort') ? step('Stops a merge and puts the files back') : step(`Merges ${qs(said) || 'another branch'} into the current branch`);
    case 'rebase': return t.some((w) => /^(-x|--exec)/.test(w)) ? null : has('--abort') ? step('Stops a rebase and puts the files back') : step('Rewrites your commits so they sit on top of others', ['history']);
    case 'cherry-pick': return step(`Copies the commit ${qs(said)} onto the current branch`);
    case 'revert': return step(`Adds a commit that undoes ${qs(said)}`);
    case 'filter-branch': case 'filter-repo': return cannot('Rewrites this project’s whole git history', 'Conn cannot tell how.', ['history']);
    case 'tag': return has('-d', '--delete') ? step(`Deletes the tag ${qs(said)}`, ['delete']) : said.length && !has('-l', '--list', '-n') ? step(`Marks a commit with the name ${q(said[0])}`) : step('Lists the tags');
    case 'remote':
      if (/^(add|set-url)$/.test(said[0])) return step(`Changes where this project’s commits are sent, to ${q(said[2] || '')}`, ['send']);
      if (/^(remove|rm)$/.test(said[0])) return step(`Forgets the online copy ${q(said[1] || '')}`);
      return /^(show|get-url|)$/.test(said[0] || '') ? step('Shows where this project’s online copy is') : null;
    case 'config': {
      if (has('--unset', '-e', '--edit', '--unset-all')) return step(`Changes a git setting${said[0] ? `, ${q(said[0])}` : ''}`);
      const set = said[0] === 'set' ? said.slice(1) : said;
      if (set.length < 2 || has('--get', '--get-all', '--list', '-l') || /^(get|list)$/.test(said[0])) return step('Shows a git setting');
      const wide = has('--global', '--system');
      const does = `Sets the git setting ${q(set[0])} to ${q(set[1])}${wide ? ' for every project on this computer' : ''}`;
      return /^(user|color|pull|branch|advice)\.|^(init\.defaultBranch|push\.default|core\.(autocrlf|filemode|quotepath|ignorecase)|fetch\.prune)$/i.test(set[0]) ? step(does, wide ? ['outside'] : []) : cannot(does, 'Conn cannot tell what that changes.', wide ? ['outside'] : []);
    }
    case 'init': return t.some((w) => /^--template/.test(w)) ? null : step('Starts keeping git history in this folder');
    case 'rm': return has('--cached') ? step('Stops git tracking files, without deleting them') : deletes([...mine, ...files], E, { folders: short('r'), note: 'Committed versions stay in git.' });
    case 'mv': return carries('Moves', mine, E);
    case 'worktree':
      if (said[0] === 'list') return step('Lists this project’s other working folders');
      if (said[0] === 'add' && mine[1]) return step(`Makes another working copy of this project in ${place(mine[1], E).said}`);
      return said[0] === 'remove' && mine[1] ? step(`Deletes the working copy ${place(mine[1], E).said}`, ['delete'], has('--force', '-f') && lost) : null;
    default: return null;
  }
}

const GH_THINGS = { pr: 'pull requests', issue: 'issues', run: 'automated runs', repo: 'a project’s page', release: 'releases' };
const GH_POSTS = { 'pr create': 'Opens a pull request', 'pr comment': 'Posts a comment', 'issue comment': 'Posts a comment', 'issue create': 'Opens an issue', 'pr review': 'Posts a review', 'release create': 'Publishes a release', 'repo create': 'Creates a project', 'issue close': 'Closes an issue', 'pr close': 'Closes a pull request', 'pr edit': 'Changes a pull request', 'issue edit': 'Changes an issue' };
function gh(a) {
  const [what, verb, name] = bare(a);
  const all = [what, verb].filter(Boolean).join(' ');
  if (Object.hasOwn(GH_THINGS, what || '') && /^(view|list|status|diff|checks|watch)$/.test(verb)) return step(`Reads ${GH_THINGS[what]} from GitHub`);
  if (all === 'auth status') return step('Shows which GitHub account is signed in');
  if (verb === 'delete') return step(`Deletes ${name ? q(name) : `a ${{ repo: 'project', release: 'release', issue: 'issue' }[what] || 'thing'}`} on GitHub`, ['delete', 'send'], FOREVER);
  if (Object.hasOwn(GH_POSTS, all)) return step(`${GH_POSTS[all]} on GitHub, where others can see it`, ['send']);
  if (all === 'pr merge') return step('Merges a pull request on GitHub, which changes the shared code', ['send']);
  if (all === 'pr checkout') return step('Gets a pull request’s files from GitHub and switches to them');
  if (all === 'repo clone') return step(`Downloads the project ${q(name || '')} from GitHub into a new folder`);
  return cannot(`Uses GitHub with your account (${q(all)})`, 'Conn cannot tell what it changes there.', ['send']);
}

// ------------------------------------------------------------- packages and projects

const TESTS = 'Runs this project’s tests';
const BUILDS = 'Builds this project';
const SERVES = 'Builds this project or starts its local server';
const LINTS = 'Checks this project’s code for mistakes';
const PYTHON = 'Checks this project’s Python code';
const TOOLS = {
  tsc: 'Checks this project’s TypeScript code', eslint: LINTS, biome: LINTS, prettier: 'Checks how this project’s code is laid out', vitest: TESTS, jest: TESTS, mocha: TESTS, ava: TESTS, pytest: TESTS, tox: TESTS, playwright: 'Runs this project’s browser tests', cypress: 'Runs this project’s browser tests',
  vite: SERVES, next: SERVES, astro: SERVES, webpack: BUILDS, rollup: BUILDS, esbuild: BUILDS, ruff: PYTHON, flake8: PYTHON, mypy: PYTHON, pylint: PYTHON, black: 'Checks how this project’s Python code is laid out', shellcheck: 'Checks a shell script for mistakes',
};
const STEERED = /^(-c|--config|--rulesdir|--resolve-plugins|--require|-r|--plugin|--import|--parser)(=|$)/;
// A project tool Conn knows by name, with the options that make it change files.
function tool(name, a, E = null) {
  if (!Object.hasOwn(TOOLS, name)) return null;
  const l = E ? plain(a).filter((w) => /[\\/~]/.test(w.text) && !w.open && place(w, E).outside).map((w) => thing(w, E, true)) : [];
  if (l.length) return cannot(`Runs ${name} on ${names(l)}`, `${awayNote(l)} Conn cannot tell what it changes there.`, ['outside']);
  const t = a.map((w) => w.text);
  if (t.some((w) => STEERED.test(w))) return cannot(`Runs ${name} with settings of its own`);
  if (name === 'tsc') return step(t.includes('--noEmit') ? TOOLS.tsc : 'Builds this project’s TypeScript code');
  if (name === 'playwright' && t[0] === 'install') return step('Downloads browsers for testing onto this computer', ['outside'], NOT_HERE);
  if (t.some((w) => /^(--fix|--write|-w|--unsafe|--apply)/.test(w)) || (name === 'black' && !t.includes('--check')) || (name === 'ruff' && t[0] === 'format' && !t.includes('--check'))) return step(`Runs ${name}, which changes this project’s code files to fix them`, ['overwrite']);
  return step(TOOLS[name]);
}

/* A script from package.json is whatever that file says, so it is read here,
   with the ones that run before and after it. */
function script(name, E, x, more = []) {
  const all = E.far || !E.cwd ? null : E.scripts(E.cwd);
  const does = `Runs this project’s ${name === 'test' ? 'tests' : `${q(name)} script`}`;
  if (typeof all?.[name] !== 'string') return cannot(does, 'Conn cannot tell what is in it.');
  if (more.some((w) => w.open)) return cannot(does, 'Conn cannot tell what it is given.');
  // What follows the name is handed to the script itself.
  const own = [all[name], ...more.map((w) => `'${w.text.replaceAll("'", "'\\''")}'`)].join(' ');
  const inside = [all[`pre${name}`], own, all[`post${name}`]].filter((s) => typeof s === 'string')
    .flatMap((text) => inner({ text }, { ...E }, x, E.win ? 'cmd' : 'bash'));
  const head = `${does}${name === 'test' ? ' with' : ', which is'} ${q([all[name], ...more.map((w) => w.text)].join(' '), 80)}`;
  return [inside.some((s) => s.kinds.includes('unknown')) ? cannot(head, 'Conn cannot tell everything it does.') : step(head),
    ...inside.filter((s) => s.kinds.some((k) => k !== 'unknown'))];
}

const NPM_KNOWN = /^(-[sDEOyfgwr]|--(silent|save|save-dev|save-exact|dev|yes|force|legacy-peer-deps|no-audit|no-fund|prefer-offline|frozen-lockfile|immutable|ignore-scripts|omit=\w+|production|no-save|if-present|workspaces?|loglevel=\w+|global|json|depth(=\d+)?|no-optional|recursive|package-lock-only|include=\w+|access(=\w+)?|tag|dry-run|version))$/;
const FROM_ADDRESS = /^(https?:|git|file:|[./~])|:\/\/|^[\w-]+\/[\w.-]+$/;
function npm(which, a, E, x) {
  const cut = a.findIndex((w) => w.text === '--');
  const mine = cut < 0 ? a : a.slice(0, cut);
  const dir = mine.findIndex((w) => /^(--prefix|-C|--dir|--cwd)$/.test(w.text));
  if (dir >= 0) {
    const scope = { ...E };
    const moved = one(RULES.cd(mine.slice(dir + 1, dir + 2), scope, { ...x, loose: false })).filter((s) => !s.quiet);
    return [...moved, ...one(npm(which, [...a.slice(0, dir), ...a.slice(dir + 2)], scope, x) || cannot(`Runs ${which}`))];
  }
  if (!mine.length && which !== 'yarn') return step(`Shows help for ${which}`);
  if (/^(-v|--version|--help|-h)$/.test(mine[0]?.text)) return step(`Shows help or the version of ${which}`);
  const [verb = 'install', ...list] = bare(mine);
  if (/^(run|run-script|test|t|start|stop|restart)$/.test(verb)) {
    const name = /^run/.test(verb) ? list[0] : verb === 't' ? 'test' : verb;
    if (!name) return step('Lists this project’s scripts');
    if (mine.some((w) => w.open && !w.quoted)) return cannot(`Runs ${which} ${verb}`);
    return script(name, E, x, given(which, a, name === verb || verb === 't' ? verb : name));
  }
  if (/^(exec|x|dlx)$/.test(verb)) return npx(a.slice(a.findIndex((w) => w.text === verb) + 1).filter((w, i) => i || w.text !== '--'), E);
  if (mine.some((w) => (w.text.startsWith('-') && !NPM_KNOWN.test(w.text)) || (w.open && !w.quoted))) return cannot(`Runs ${which} ${q(verb)}`, 'It has an option Conn does not know, so Conn cannot tell what it does.');
  const wide = verb === 'global' || mine.some((w) => /^(-g|--global)$/.test(w.text));
  const where = wide ? 'on this computer, for every project' : 'in this project';
  const kinds = wide ? ['outside'] : [];
  switch (verb) {
    case 'install': case 'i': case 'add': case 'ci': case 'global': {
      const get = verb === 'global' ? list.slice(1) : list;
      if (get.some((n) => FROM_ADDRESS.test(n))) return step(`Installs ${qs(get)} ${where}, straight from that address`, ['download', ...kinds], 'It can run its own code while it installs.');
      return step(installs(get, where), kinds, get.length > 0 && 'A package can run its own code while it installs.');
    }
    case 'update': case 'up': case 'upgrade': return step(`Downloads newer versions of ${qs(list) || 'packages'} and installs them ${where}`, kinds);
    case 'uninstall': case 'remove': case 'rm': case 'un': return step(`Removes ${qs(list) || 'packages'} from ${wide ? 'this computer' : 'this project'}`, kinds);
    case 'ls': case 'list': case 'outdated': case 'view': case 'info': case 'why': case 'explain': case 'root': case 'whoami': return step('Shows information about packages');
    case 'audit': return step(list[0] === 'fix' ? 'Installs newer versions of packages with known security problems' : 'Checks the installed packages for known security problems');
    case 'pack': return step('Packs this project into one file');
    case 'publish': return mine.some((w) => w.text === '--dry-run') ? step('Checks what publishing would send, without sending it') : step('Publishes this project for anyone to download', ['send'], 'A published version is hard to take back.');
    case 'unpublish': return step('Removes a published package, for everyone who uses it', ['delete', 'send']);
    case 'create': case 'init': return list.length ? step(`Downloads the starter ${q(`create-${list[0]}`)} from the internet and runs it to set up a new project`, ['download']) : verb === 'init' ? step('Creates a package.json file for this project') : null;
    // yarn build and pnpm build run the script of that name.
    default: return which !== 'npm' && E.cwd && typeof E.scripts(E.cwd)?.[verb] === 'string' ? script(verb, E, x, given(which, a, verb)) : null;
  }
}

// The words a script is handed: those after --, or for yarn, pnpm and bun all after its name.
function given(which, a, name) {
  const cut = a.findIndex((w) => w.text === '--');
  if (cut >= 0) return a.slice(cut + 1);
  return which === 'npm' ? [] : a.slice(a.findIndex((w) => w.text === name) + 1);
}

function npx(a, E) {
  const at = a.findIndex((w) => !w.text.startsWith('-'));
  if (at < 0 || a[at].open || a.slice(0, at).some((w) => !/^(-y|--yes|-q|--quiet|--no-install|--bun)$/.test(w.text))) return cannot('Runs a package, downloading it from the internet if it is not here yet', 'Conn cannot tell which.', ['download']);
  const name = a[at].text.replace(/(.)@[^/]*$/, '$1');
  const here = E.cwd && !E.far && /^[\w@./-]+$/.test(name) && E.stat(S.join(E.cwd, `node_modules/.bin/${name.split('/').pop()}`));
  const known = tool(name, a.slice(at + 1), E.far ? null : E);
  if (here) return known || cannot(`Runs ${q(name)}, one of this project’s packages`);
  const does = `Runs ${q(name)}, downloading it from the internet if it is not here yet`;
  return known ? [step(does, ['download']), known] : cannot(does, CANNOT, ['download']);
}

function pip(a) {
  const verb = a[0]?.text;
  if (/^(list|show|freeze|check)$/.test(verb)) return step('Lists the installed Python packages');
  const o = options(a.slice(1), '-U -q -e -y --upgrade --quiet --user --no-cache-dir --break-system-packages --editable --yes --no-deps --system', '-r -c --requirement --constraint -i --index-url --extra-index-url');
  if (!o || !/^(install|uninstall)$/.test(verb || '')) return cannot('Works on the installed Python packages', 'Conn cannot tell how.');
  const list = o.rest.map((w) => w.text);
  if (verb === 'uninstall') return step(`Removes the Python packages ${qs(list)}`);
  const from = o.get('-i', '--index-url', '--extra-index-url');
  const named = o.get('-r', '--requirement');
  if (list.length && list.every((n) => /^\.(\[|$)/.test(n))) return step('Installs this project for Python, and downloads the packages it needs');
  if (list.some((n) => FROM_ADDRESS.test(n))) return step(`Installs ${qs(list)} for Python, straight from that address`, ['download'], 'It can run its own code while it installs.');
  return step(named ? `Downloads the packages listed in ${q(named.text)} from the internet and installs them for Python` : installs(list, 'for Python', from ? q(site(from.text).host) : undefined), from ? ['download'] : []);
}

function software(a) {
  const [verb, ...list] = bare(a);
  if (/^(install|add|reinstall)$/.test(verb)) return step(`Downloads and installs ${qs(list) || 'software'} on this computer`, ['outside'], NOT_HERE);
  if (/^(remove|uninstall|purge|autoremove|del|erase)$/.test(verb)) return step(`Removes ${qs(list) || 'software'} from this computer`, ['outside', 'delete']);
  if (/^(upgrade|dist-upgrade|full-upgrade)$/.test(verb)) return step(`Updates ${qs(list) || 'the software'} on this computer`, ['outside']);
  if (verb === 'update') return step('Gets the latest list of software that can be installed');
  return /^(list|search|info|show|policy)$/.test(verb) ? step('Looks up software for this computer') : null;
}

const builds = (tests = 'test') => (a) => {
  const verb = a[0]?.text;
  if (a.some((w) => /^--config/.test(w.text))) return null;
  const get = bare(a.slice(1));
  return { build: step(BUILDS), check: step('Checks this project’s code'), vet: step(LINTS), clippy: step(LINTS), run: get.some((n) => /@|:\/\//.test(n)) ? cannot(`Downloads ${qs(get)} from the internet and runs it`, CANNOT, ['download']) : step('Builds this project and starts it'), [tests]: step('Builds this project and runs its tests'), fmt: step('Tidies the layout of this project’s code', ['overwrite']), doc: step('Builds this project’s documentation'),
    clean: step('Deletes this project’s build files', ['delete'], 'They can be built again.'), restore: step(installs([], 'in this project')), add: step(installs(get, 'in this project')), get: step(installs(get, 'in this project')), mod: step('Updates the list of packages this project uses, and may download them'),
    install: step(installs(get, 'on this computer'), ['outside'], NOT_HERE), publish: step('Publishes this project for anyone to download', ['send'], 'A published version is hard to take back.') }[verb] || null;
};
const recipe = (file) => (a) => cannot(`Runs ${bare(a).length ? `the ${qs(bare(a))} steps` : 'the steps'} written in this project’s ${file}`, 'Conn cannot tell what they do.');

function docker(a, E) {
  const [verb, second = ''] = bare(a);
  const all = `${verb} ${second}`.trim();
  if (/^(ps|images|logs|inspect|version|info|stats|top|port|history)$/.test(verb) || /^(container|image|volume|network|compose) (ls|list|ps|logs|inspect|config)$/.test(all)) return step('Shows information about containers');
  if (/^(rm|rmi|prune)$/.test(verb) || /^\w+ (rm|prune)$/.test(all)) return step('Deletes containers, or the images or data they use', ['delete'], FOREVER);
  if (all === 'compose down') return a.some((w) => /^(-v|--volumes)$/.test(w.text)) ? step('Stops this project’s containers and deletes their data', ['delete'], FOREVER) : step('Stops this project’s containers');
  if (/^compose (up|start|restart)$/.test(all)) return step('Starts the containers set up in this project’s compose file');
  if (/^(stop|start|restart|kill)$/.test(verb)) return step(`${{ start: 'Starts', restart: 'Restarts' }[verb] || 'Stops'} the container ${q(second)}`);
  if (/^(run|exec)$/.test(verb)) {
    const l = things(a.flatMap((w, i) => (/^(-v|--volume)$/.test(a[i - 1]?.text) ? [{ ...w, text: w.text.split(':')[0] }] : [])).filter((w) => /^[./~]/.test(w.text)), E, true);
    return cannot(`Runs a program in a container${l.length ? `, which can change ${names(l)}` : ''}`, CANNOT, awayKind(l));
  }
  if (verb === 'build') return cannot('Builds a container from the steps in a Dockerfile', 'Conn cannot tell what those steps do.');
  if (verb === 'pull') return step(`Downloads the container image ${q(second)}`);
  if (verb === 'push') return step(`Uploads the container image ${q(second)}, where others may get it`, ['send']);
  return cannot(`Uses containers (${q(all)})`);
}

function database(a) {
  const cut = /\b(drop|delete|truncate|flushall|flushdb)\b/i.exec(a.map((w) => w.text).join(' '));
  return cut ? step(`Runs commands on a database, one of them ${cut[1].toUpperCase()}, which deletes data`, ['delete'], FOREVER) : cannot('Runs commands on a database', 'Conn cannot tell what they change.');
}

function opens(a, E) {
  const o = options(a, '-R -g', '-a');
  const w = o?.rest[0];
  if (!w) return null;
  if (/^https?:/i.test(w.text)) return step(`Opens ${site(w.text).said} in your browser`, w.open ? ['send'] : []);
  if (/^[a-z][\w+.-]+:[^\\/]/i.test(w.text) || o.has('-a')) return null;
  // Opening a program or a script runs it.
  const p = thing(w, E);
  return kindOf(p, E) === 'dir' || /\.(html?|pdf|md|txt|csv|json|log|png|jpe?g|gif|svg|webp|docx?|xlsx?|pptx?)$/i.test(w.text) ? step(`Opens ${p.said} in the app you use for it`, awayKind([p])) : cannot(`Opens ${p.said}, which may run it`);
}

// A signal may come first. Any other option changes which programs it reaches.
function stops(a, how) {
  const rest = a.filter((w, i) => !(i === 0 && /^-(\d+|(SIG)?[A-Z]+[12]?)$/.test(w.text)) && !(i < 2 && w.text === '-f'));
  return !rest.length || rest.some((w) => w.text.startsWith('-')) ? cannot('Stops running programs', `Conn cannot tell which. ${LOST_WORK.replace('it', 'them')}`) : step(`Stops ${how} ${qs(rest.map((w) => w.text))}`, [], LOST_WORK);
}
const quiet = () => [];
const off = () => step('Shuts down this computer', ['system'], 'Unsaved work is lost.');
const disk = () => step('Erases a disk, or changes how it is divided up', ['system', 'delete'], FOREVER);

const RULES = {
  true: quiet, ':': quiet, false: quiet, exit: quiet, wait: quiet, return: quiet, break: quiet, continue: quiet, shift: quiet, clear: quiet, shopt: quiet, unset: quiet,
  // After set -e a step that fails ends it, so what follows a cd is where it went.
  set: (a, E, x) => { if (a.some((w) => /^[-+][a-z]*e/.test(w.text))) E.strict = !x.loose && !a.some((w) => /^\+[a-z]*e/.test(w.text)); return a.every((w, i) => /^[-+][a-zA-Z]+$/.test(w.text) || /^[-+]\w*o$/.test(a[i - 1]?.text)) ? [] : cannot('Changes the shell’s own settings', 'Conn cannot tell how.'); },
  date: (a) => (a.some((w) => /^(-s|--set|\d+$)/.test(w.text)) ? step('Changes the computer’s clock', ['system']) : step('Shows the date')),
  hostname: (a) => (a.some((w) => !/^-[a-zA-Z]$/.test(w.text)) ? step('Changes this computer’s name', ['system']) : step('Shows this computer’s name')),
  read: () => step('Reads a line of text'),
  printenv: () => step('Shows the settings programs are started with, which can include passwords and keys'),
  history: (a) => (a.length ? null : step('Shows the commands you have typed before')),
  export: (a, E) => a.flatMap((w) => assigns(w.text, E)),
  alias: (a, E) => { for (const w of a) E.made.add(w.text.split('=')[0]); return a.length ? cannot('Gives a command a new meaning', 'Conn cannot tell what that name does from here on.') : step('Lists the short names for commands'); },
  source: (a, E) => cannot(`Runs the commands in ${a.length ? thing(a[0], E).said : 'a file'}`, 'Conn cannot tell what they do.'),
  trap: (a, E, x) => (a.length && !/^(-|)$/.test(a[0].text) ? inner(a[0], { ...E }, x, 'bash') : []),
  eval: (a, E, x) => (a.find((w) => w.fetched) ? download(a.find((w) => w.fetched).fetched) : inner({ open: a.some((w) => w.open), text: a.map((w) => w.text).join(' ') }, E, x, 'bash')),
  cd: (a, E) => {
    const to = a.find((w) => !/^-[LPe]$/.test(w.text)) || { text: E.home || '~' };
    const p = to.text === '-' ? { said: 'it was in before' } : place(to, E);
    E.cwd = p.at || null;
    const there = !E.knows || !p.at || E.fresh.has(p.at) || E.stat(p.at) === 'dir';
    E.shaky ||= !there && !E.strict;
    if (!p.at) return cannot(to.ran ? 'Moves to a folder the step before names' : `Moves to the folder ${p.said}`, 'Conn cannot tell where that is.');
    const does = `Works in ${p.whole ? p.said : `the folder ${p.said}`}`;
    return p.outside ? step(`${does}, outside this project`, ['outside']) : { ...step(there ? does : `${does}, if it is there by then`), quiet: there };
  },

  rm: (a, E) => { const o = options(a, '-r -R -f -i -I -d -v --recursive --force --interactive --dir --verbose --no-preserve-root --one-file-system --preserve-root'); return o ? deletes(o.rest, E, { folders: o.has('-r', '-R', '--recursive') }) : cannot('Deletes files', 'It has an option Conn does not know, so Conn cannot tell exactly what.', ['delete']); },
  unlink: (a, E) => deletes(a, E),
  shred: (a, E) => { const o = options(a, '-u -z -f -v -x --remove --zero --force --verbose', '-n -s --iterations --size'); return o ? deletes(o.rest, E, { note: 'It cannot be recovered.' }) : cannot('Destroys files', 'Conn cannot tell which.', ['delete']); },
  rmdir: (a, E) => { const o = options(a, '-p -v --parents --verbose --ignore-fail-on-non-empty'); return o ? step(`Deletes ${names(things(o.rest, E, true))}, only if it is empty`) : null; },
  mkdir: (a, E, x) => { const o = options(a, '-p -v --parents --verbose', '-m --mode'); const l = o?.rest.map((w) => place(w, E)); if (!x.loose) l?.forEach((p) => E.fresh.add(p.at)); return l?.length ? step(`Creates the folder${l.length > 1 ? 's' : ''} ${names(l)}`, awayKind(l), awayNote(l)) : null; },
  touch: (a, E) => { const o = options(a, '-a -m -c -h', '-d -r -t'); const l = o?.rest.map((w) => place(w, E)); return l?.length ? step(`Creates ${names(l)} as an empty file, or changes its date if it exists`, awayKind(l), awayNote(l)) : null; },
  cp: (a, E) => { const o = options(a, '-r -R -a -f -i -n -p -v -u -L -P -H -d -l -s -x --recursive --archive --force --verbose --no-clobber --update --preserve', '-t --target-directory'); return o && carries('Copies', [...o.rest, ...one(o.get('-t', '--target-directory'))], E); },
  mv: (a, E) => { const o = options(a, '-f -i -n -v -u --force --verbose --no-clobber', '-t --target-directory'); return o && carries('Moves', [...o.rest, ...one(o.get('-t', '--target-directory'))], E); },
  ln: (a, E) => { const o = options(a, '-s -f -n -v -r -T --symbolic --force --no-dereference --relative'); if (o?.rest.length !== 2) return null; const [from, to] = o.rest.map((w) => place(w, E)); const lost = o.has('-f', '--force'); return step(`Makes ${to.said} a link to ${from.said}`, [...(lost ? ['overwrite'] : []), ...awayKind([from, to])], awayNote([from, to]), lost && 'What is there now is replaced.'); },
  chmod: (a, E) => {
    const o = options(a.map((w) => (/^-[rwxXst]+$/.test(w.text) ? { ...w, text: `a${w.text}` } : w)), '-R -v -c -f --recursive --verbose');
    if (!o || o.rest.length < 2) return null;
    const l = things(o.rest.slice(1), E, o.has('-R', '--recursive'));
    const how = o.rest[0].text;
    return step(/^[ugoa]*\+x$/.test(how) ? `Lets ${names(l)} be run as a program` : `Changes who can read, change or run ${names(l)}`, awayKind(l), awayNote(l), /^0?777$/.test(how) && 'Anyone using this computer could change it.');
  },
  chown: (a, E) => { const o = options(a, '-R -v -h --recursive'); if (!o || o.rest.length < 2) return null; const l = things(o.rest.slice(1), E, o.has('-R', '--recursive')); return step(`Changes who owns ${names(l)}`, awayKind(l), awayNote(l)); },
  truncate: (a, E) => { const o = options(a, '-c --no-create', '-s --size -r'); return o && step(`Cuts ${names(things(o.rest, E))} to a set size`, ['overwrite'], 'What is past that is lost.'); },
  dd: (a, E) => { const out = a.find((w) => w.text.startsWith('of=')); return out ? one(writes({ ...out, text: out.text.slice(3) }, E, { what: 'raw data' })) : step('Copies raw data'); },
  tee: (a, E) => { const o = options(a, '-a -i --append'); return o && o.rest.flatMap((w) => one(writes(w, E, { add: o.has('-a', '--append') }))); },

  sort: (a, E, x) => { const o = options(a, '-r -n -u -f -h -V -b -g -M -s -z -c -R --reverse --unique --numeric-sort --human-numeric-sort --version-sort', '-k -t -S --key --field-separator -o --output'); const out = o?.get('-o', '--output'); return o && [...one(filter('sorts the lines', 'the sorted lines of', o.rest, E, x)), ...(out ? one(writes(out, E)) : [])]; },
  uniq: (a, E, x) => { const o = options(a, '-c -d -u -i -D --count --repeated --unique', '-f -s -w'); return o && [...one(filter('drops repeated lines', 'the lines, without repeats, of', o.rest.slice(0, 1), E, x)), ...(o.rest[1] ? one(writes(o.rest[1], E)) : [])]; },
  grep: (a, E, x) => searches(a, E, x), egrep: (a, E, x) => searches(a, E, x), fgrep: (a, E, x) => searches(a, E, x), rg: (a, E, x) => searches(a, E, x, true), ag: (a, E, x) => searches(a, E, x, true),
  sed, gsed: sed,
  awk: (a, E, x) => { const [rule, ...files] = options(a, '', '-F -v')?.rest || []; return !rule || rule.open || /system|getline|[|>@]|close/.test(rule.text) ? cannot('Runs an awk script written in this command') : filter('picks out parts of each line', 'parts of each line of', files, E, x); },
  find,
  fd: (a) => (options(a, '-H -I -a -i -s -g -F -l -L -0 --hidden --no-ignore', '-e -t -d -E --extension --type --max-depth --exclude') ? step('Looks for files') : cannot('Looks for files, and may do something with each')),
  tar: (a, E) => {
    const o = options(/^[cxtzjJvfpk]+$/.test(a[0]?.text) ? [{ ...a[0], text: `-${a[0].text}` }, ...a.slice(1)] : a, '-c -x -t -z -j -J -v -p -k --create --extract --list --gzip --verbose --keep-old-files', '-f -C --file --directory --exclude --strip-components');
    if (!o) return cannot('Packs or unpacks files');
    const file = o.get('-f', '--file');
    if (o.has('-x', '--extract')) return unpacks(file, o.get('-C', '--directory'), E);
    if (o.has('-t', '--list')) return step(`Lists what is in ${file ? thing(file, E).said : 'an archive'}`);
    const l = things(o.rest, E, true);
    return [step(`Packs ${names(l) || 'files'} into one file`, awayKind(l), awayNote(l)), ...(file && file.text !== '-' ? one(writes(file, E, { what: 'the packed files' })) : [])];
  },
  unzip: (a, E) => { const o = options(a, '-o -q -n -l -j -v -t -u', '-d -x'); return o?.rest.length ? (o.has('-l', '-v', '-t') ? step(`Lists what is in ${thing(o.rest[0], E).said}`) : unpacks(o.rest[0], o.get('-d'), E)) : null; },
  zip: (a, E) => { const o = options(a, '-r -q -9 -j -u -y', '-x'); if (!o || o.rest.length < 2) return null; const l = things(o.rest.slice(1), E, true); return [step(`Packs ${names(l)} into one file`, awayKind(l), awayNote(l)), ...one(writes(o.rest[0], E, { what: 'the packed files' }))]; },
  gzip: (a, E, x) => { const o = options(a, '-d -c -k -f -v -9 -1 -n --decompress --stdout --keep'); return o && (o.rest.length && !o.has('-c', '--stdout') ? step(`Compresses or unpacks ${names(things(o.rest, E))} in place`) : filter('compresses or unpacks it', 'the contents, compressed or unpacked, of', o.rest, E, x)); },

  curl, wget, ssh, nc: connects, ncat: connects, netcat: connects, socat: connects, telnet: connects, ftp: connects, sftp: connects,
  scp: (a, E) => copiesFar(a, E, '-r -p -q -C -v -B', '-P -i'),
  rsync: (a, E) => copiesFar(a, E, '-a -v -z -r -l -p -t -g -o -D -h -n -u -P --archive --verbose --compress --recursive --progress --partial --dry-run --stats --delete --delete-after --delete-excluded', '--exclude --include --exclude-from'),
  ping: (a) => { const h = a.find((w, i) => !w.text.startsWith('-') && !/^-[cnwWis]$/.test(a[i - 1]?.text)); return h ? step(`Checks whether ${q(h.text)} answers over the network`, h.open ? ['send'] : []) : null; },
  dig: (a) => step(`Looks up the internet address of ${qs(bare(a))}`, a.some((w) => w.open) ? ['send'] : []),

  git, gh,
  npm: (a, E, x) => npm('npm', a, E, x), pnpm: (a, E, x) => npm('pnpm', a, E, x), yarn: (a, E, x) => npm('yarn', a, E, x), bun: (a, E, x) => npm('bun', a, E, x),
  npx, bunx: npx, pnpx: npx, uvx: npx, pip, pip3: pip,
  uv: (a, E, x) => ({ pip: () => pip(a.slice(1)), run: () => (a[1] && !a[1].text.startsWith('-') ? program(a.slice(1), E, x) : null), sync: () => step(installs([], 'in this project')), lock: () => step('Updates the list of packages this project uses'), add: () => step(installs(bare(a.slice(1)), 'in this project')) }[a[0]?.text]?.() || null),
  cargo: builds(), go: builds(), dotnet: builds(), make: recipe('Makefile'), just: recipe('justfile'),
  apt: software, 'apt-get': software, dnf: software, yum: software, brew: software, choco: software, winget: software, scoop: software, snap: software, apk: software, zypper: software,
  docker, podman: docker, 'docker-compose': (a, E) => docker([{ text: 'compose' }, ...a], E),
  kubectl: (a) => (/^(get|describe|logs|top|version)$/.test(a[0]?.text) ? step('Reads from your server cluster') : a[0]?.text === 'delete' ? step(`Deletes ${qs(bare(a).slice(1)) || 'things'} from your server cluster`, ['delete', 'send']) : cannot(`Changes your server cluster (${q(a[0]?.text || '')})`, 'Conn cannot tell what the effect is.', ['send'])),
  terraform: (a) => ({ destroy: step('Destroys the servers and services this project set up', ['delete', 'send'], FOREVER), apply: step('Changes the servers and services this project has set up', ['send'], 'This can cost money or take things offline.'), plan: step('Checks what would change in this project’s servers'), validate: step('Checks this project’s server setup') }[a[0]?.text] || null),
  psql: database, mysql: database, sqlite3: database, mongosh: database, 'redis-cli': database,

  kill: (a) => (a[0]?.text === '-l' ? step('Lists signals') : stops(a, 'the running program with the number')), pkill: (a) => stops(a, 'every running program whose name matches'), killall: (a) => stops(a, 'every running program named'),
  shutdown: () => step('Shuts down or restarts this computer', ['system'], 'Unsaved work is lost.'), poweroff: off, halt: off, reboot: () => step('Restarts this computer', ['system'], 'Unsaved work is lost.'),
  systemctl: (a) => { const [verb = '', name] = bare(a); return /^(status|is-active|is-enabled|list-units|show|cat)$/.test(verb) ? step(`Shows the state of ${name ? q(name) : 'this computer’s services'}`) : /^(poweroff|reboot|halt|suspend|kexec)$/.test(verb) ? RULES.shutdown() : step(`Changes this computer’s background services (${q([verb, name].filter(Boolean).join(' '))})`, ['system']); },
  crontab: (a) => (a.some((w) => w.text === '-l') ? step('Lists the commands set to run by themselves') : a.some((w) => w.text === '-r') ? step('Deletes every command set to run by itself', ['delete', 'system'], FOREVER) : step('Sets commands to run by themselves later', ['system', 'outside'], 'They keep running after this chat.')),
  fdisk: disk, diskpart: disk, format: disk, open: opens, 'xdg-open': opens, explorer: opens,
};
Object.assign(RULES, { pushd: RULES.cd, popd: (a, E, x) => RULES.cd([{ text: '-' }], E, x), '.': RULES.source, declare: RULES.export, typeset: RULES.export, readonly: RULES.export, local: RULES.export, gawk: RULES.awk, mawk: RULES.awk, gunzip: RULES.gzip, tofu: RULES.terraform, nslookup: RULES.dig, host: RULES.dig });

// ------------------------------------------------------------- PowerShell

/* -Path x -Recurse, shortened as PowerShell lets them be: -Rec, -fo. Null when
   one is not known. A comma's words after a value stay in `rest`. */
function params(args, flags, valued) {
  const has = new Set();
  const values = {};
  const rest = [];
  const own = [...flags, ...valued];
  const all = [...own, 'ErrorAction', 'EA', 'Verbose', 'WarningAction'];
  for (let i = 0; i < args.length; i++) {
    const m = !args[i].quoted && /^-([A-Za-z]\w*)(?::([^]*))?$/.exec(args[i].text);
    if (!m) { rest.push(args[i]); continue; }
    const want = m[1].toLowerCase();
    const name = all.find((n) => n.toLowerCase() === want) || all.find((n) => n.toLowerCase().startsWith(want));
    if (!name) return null;
    has.add(name);
    if (flags.includes(name) || name === 'Verbose') continue;
    values[name] = m[2] ? { ...args[i], text: m[2] } : args[++i];
    if (!values[name]) return null;
  }
  return { has: (n) => has.has(n), get: (...n) => n.map((v) => values[v]).find(Boolean), rest };
}
const PATHS = ['Path', 'LiteralPath'];
const filesOf = (p) => [...one(p.get(...PATHS)), ...p.rest];

function blocks(a, E, x, say) {
  if (a.some((w) => w.open && w.block === undefined)) return cannot(say);
  return [step(say), ...a.filter((w) => w.block !== undefined).flatMap((w) => quietTests(walk(w.block, { ...E, vars: new Map(), raw: w.block, item: true }, x.depth + 1), w.block))];
}
// { $_.Length -gt 5 } only asks about each one.
const ASKS = /^\s*(-not\s+|!)?\$_(\.\w+)*(\s+-(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|in)\s+('[^']*'|"[^"$`]*"|[\w.*]+))?(\s+-(and|or)\s+\$_(\.\w+)*\s+-\w+\s+('[^']*'|"[^"$`]*"|[\w.*]+))*\s*$/i;
const quietTests = (steps, text) => (ASKS.test(text) ? [] : steps);

function psCarry(verb) {
  return (a, E) => {
    const p = params(a, ['Recurse', 'Force', 'PassThru'], [...PATHS, 'Destination', 'Filter', 'Include', 'Exclude']);
    const l = p && [...filesOf(p), ...one(p.get('Destination'))];
    return l && carries(verb, l, E);
  };
}

function psWeb(a, E) {
  const p = params(a, ['UseBasicParsing', 'SkipCertificateCheck', 'PassThru'], ['Uri', 'OutFile', 'Method', 'Body', 'InFile', 'Headers', 'ContentType', 'UserAgent', 'TimeoutSec', 'Form']);
  const to = p && (p.get('Uri') || p.rest[0]);
  if (!to) return cannot('Contacts a website', 'Conn cannot tell what is sent or saved.', ['send']);
  const s = site(to.text);
  const method = (p.get('Method')?.text || 'GET').toUpperCase();
  const local = s.local && !to.open;
  const kinds = local ? [] : ['send'];
  const first = p.get('InFile') ? step(`Sends ${thing(p.get('InFile'), E).said} to ${s.said}`, kinds)
    : p.get('Body', 'Form') ? step(`Sends data to ${s.said}`, kinds)
      : method === 'DELETE' ? step(`Asks ${s.said} to delete something`, [...kinds, 'delete'])
        : !/^(GET|HEAD)$/.test(method) ? step(`Asks ${s.said} to change something (${q(method)})`, kinds)
          : !local && a.some((w) => w.open) ? cannot(`Contacts ${s.said} and sends it ${LATE}`, 'Conn cannot tell what is sent.', kinds) : step(`Downloads from ${s.said}`);
  if (!local) first.from = s.said;
  return [first, ...(p.get('OutFile') ? saves(p.get('OutFile'), E) : [])];
}

function setting(a, E) {
  const p = a.find((w, i) => /^-(Path|LiteralPath)$/i.test(a[i - 1]?.text)) || plain(a)[0];
  return /^(hk\w+:|registry::)/i.test(p?.text) ? step(`Changes the Windows setting ${q(p.text)}`, ['system'], 'It is outside this project.') : p ? step(`Changes a property of ${thing(p, E).said}`) : null;
}

const writer = (how) => (a, E) => {
  const p = params(a, ['NoNewline', 'Force', 'PassThru', 'Append', 'NoClobber'], [...PATHS, 'FilePath', 'Value', 'InputObject', 'Encoding', 'Width']);
  const to = p && (p.get('FilePath', ...PATHS) || p.rest[0]);
  return to ? one(writes(to, E, { add: how === 'add' || p.has('Append'), what: how ? 'text' : 'the result' })) : null;
};
const shows = (what) => (a, E) => { const p = params(a, ['Raw', 'Force'], [...PATHS, 'Algorithm']); return p && filesOf(p).length ? reads(filesOf(p), E, `Shows ${what} of`) : null; };
const says = (phrase, kinds = []) => () => step(phrase, kinds);
const service = (verb) => (a) => step(`${verb} the background service ${qs(bare(a))}`, ['system']);
const arranges = (say) => (a, E, x) => blocks(a, E, x, say);

const POWERSHELL = {
  // Only the object. What is done with it is code, and said to be.
  'new-object': (a) => (/^(System\.)?Net\.WebClient$/i.test(a[0]?.text) ? [] : null),
  'remove-item': (a, E, x) => {
    const p = params(a, ['Recurse', 'Force', 'Confirm', 'WhatIf'], [...PATHS, 'Include', 'Exclude', 'Filter']);
    if (!p) return cannot('Deletes files', 'Conn cannot tell which.', ['delete']);
    if (p.has('WhatIf')) return step('Shows what would be deleted, without deleting it');
    return !filesOf(p).length && x.piped ? step('Deletes everything the step before lists', ['delete'], FOREVER) : deletes(filesOf(p), E, { folders: p.has('Recurse') });
  },
  'get-childitem': (a, E) => { const p = params(a, ['Recurse', 'Force', 'File', 'Directory', 'Name', 'Hidden'], [...PATHS, 'Filter', 'Include', 'Exclude', 'Depth']); const l = p && things(filesOf(p), E, true); return l && step(`Lists the files${l.length ? ` in ${names(l)}` : ''}`, awayKind(l), awayNote(l)); },
  'get-content': (a, E, x) => { const p = params(a, ['Raw', 'Wait'], [...PATHS, 'TotalCount', 'Tail', 'Head', 'First', 'Last', 'Encoding', 'ReadCount', 'Delimiter']); return p && filter('', '', filesOf(p), E, x); },
  'set-content': writer('set'), 'add-content': writer('add'), 'out-file': writer(''), 'copy-item': psCarry('Copies'), 'move-item': psCarry('Moves'),
  'rename-item': (a, E) => { const p = params(a, ['Force'], [...PATHS, 'NewName']); const [from, to] = p ? [...filesOf(p), ...one(p.get('NewName'))] : []; return to ? step(`Renames ${thing(from, E).said} to ${q(to.text)}`) : null; },
  'new-item': (a, E) => {
    const p = params(a, ['Force'], ['Path', 'Name', 'ItemType', 'Type', 'Value', 'Target']);
    const at = p && (p.get('Path') || p.rest[0]);
    const name = p?.get('Name');
    if (!at && !name) return null;
    const to = place(at && name ? { ...at, text: `${at.text}/${name.text}` } : at || name, E);
    const dir = /^dir/i.test(p.get('ItemType', 'Type')?.text);
    const lost = p.has('Force') && !dir;
    return step(`Creates the ${dir ? 'folder' : 'file'} ${to.said}`, [...(lost ? ['overwrite'] : []), ...awayKind([to])], awayNote([to]), lost && 'If it exists, what is in it is lost.');
  },
  'invoke-webrequest': psWeb, 'invoke-restmethod': psWeb,
  'start-bitstransfer': (a, E) => { const p = params(a, [], ['Source', 'Destination']); const [from, to] = p ? [p.get('Source'), p.get('Destination'), ...p.rest].filter(Boolean) : []; return from ? [step(`Downloads from ${site(from.text).said}`), ...(to ? saves(to, E) : [])] : null; },
  'invoke-expression': (a, E, x) => { const w = a.find((v) => !/^-Command$/i.test(v.text)); const from = w ? w.fetched : x.from; return from ? download(from) : w ? inner(w, E, x, 'powershell') : cannot('Runs whatever the step before gives it, as commands', 'Conn cannot tell what that is.'); },
  'start-process': (a, E, x) => {
    const p = params(a, ['Wait', 'NoNewWindow', 'PassThru'], ['FilePath', 'ArgumentList', 'Verb', 'WorkingDirectory', 'WindowStyle']);
    const words = p && [...one(p.get('FilePath')), ...p.rest.slice(0, p.get('FilePath') ? 0 : 1), ...one(p.get('ArgumentList')), ...p.rest.slice(p.get('FilePath') ? 0 : 1)];
    if (!words?.length) return cannot('Starts a program');
    return [...(/^runas$/i.test(p.get('Verb')?.text) ? [step('Runs the next step with admin rights, so it can change anything on this computer', ['admin'])] : []),
      ...(/^https?:/i.test(words[0].text) ? one(opens(words, E)) : inner({ open: words.some((w) => w.open), text: words.map((w) => w.text).join(' ') }, E, x, 'cmd'))];
  },
  'stop-process': (a) => { const n = plain(a); return step(n.length ? `Stops the running program ${qs(n.map((w) => w.text))}` : 'Stops the programs the step before lists', [], LOST_WORK); },
  'stop-computer': off, 'restart-computer': () => RULES.reboot(), 'set-executionpolicy': () => step('Changes which scripts Windows allows to run', ['system'], 'That is a safety check for the whole computer.'),
  'set-location': (a, E, x) => RULES.cd(a.filter((w) => !/^-(Path|LiteralPath)$/i.test(w.text)), E, x), 'pop-location': (a, E, x) => RULES.cd([{ text: '-' }], E, x), 'get-location': says('Shows which folder it is in'),
  'test-path': (a, E) => { const p = params(a, ['IsValid'], [...PATHS, 'PathType']); const [w] = p ? filesOf(p) : []; return w ? step(`Checks whether ${place(w, E).said} exists`) : null; },
  'select-string': (a, E, x) => {
    const p = params(a, ['CaseSensitive', 'SimpleMatch', 'Quiet', 'List', 'AllMatches', 'NotMatch'], ['Pattern', ...PATHS, 'Context', 'Encoding']);
    const what = p && (p.get('Pattern') || p.rest.shift());
    if (!what) return null;
    return filesOf(p).length ? reads(filesOf(p), E, `Searches for ${q(what.text, 40)} in`) : step(`${p.has('NotMatch') ? 'Drops' : 'Keeps only'} the lines with ${q(what.text, 40)}`);
  },
  'where-object': arranges('Keeps only some of them'), 'foreach-object': arranges('Goes through them one by one'), 'select-object': arranges('Picks out some of them'), 'sort-object': arranges('Sorts them'), 'measure-object': arranges('Counts them'), 'group-object': arranges('Groups them'),
  'format-table': arranges('Lays them out'), 'format-list': arranges('Lays them out'), 'convertto-json': arranges('Lays them out'), 'convertfrom-json': arranges('Reads it as data'),
  'expand-archive': (a, E) => { const p = params(a, ['Force'], [...PATHS, 'DestinationPath']); const [from, to] = p ? [...filesOf(p), ...one(p.get('DestinationPath'))] : []; return from ? unpacks(from, to, E) : null; },
  'get-process': says('Lists the programs that are running'), 'get-service': says('Lists background services'), 'get-date': says('Shows the date'), 'get-command': (a) => step(finds(plain(a))), 'get-item': shows('the size and dates'), 'get-filehash': shows('the checksum'), 'get-itemproperty': says('Shows a setting'),
  'start-sleep': says('Waits a while'), 'write-host': says('Prints text'), 'write-output': says('Prints text'), 'write-error': says('Prints text'), 'out-null': quiet, 'out-string': quiet, 'out-host': quiet,
  'stop-service': service('Stops'), 'restart-service': service('Restarts'), 'start-service': service('Starts'), 'set-itemproperty': setting, 'new-itemproperty': setting, 'remove-itemproperty': setting,
  'install-module': (a) => step(installs(bare(a).slice(0, 1), 'on this computer'), ['outside'], NOT_HERE),
};
const PS_ALIAS = {
  ri: 'remove-item', rm: 'remove-item', del: 'remove-item', erase: 'remove-item', rd: 'remove-item', rmdir: 'remove-item', gci: 'get-childitem', ls: 'get-childitem', dir: 'get-childitem', gc: 'get-content', cat: 'get-content', type: 'get-content', sc: 'set-content', ac: 'add-content',
  cp: 'copy-item', copy: 'copy-item', cpi: 'copy-item', mv: 'move-item', move: 'move-item', mi: 'move-item', ren: 'rename-item', rni: 'rename-item', ni: 'new-item', md: 'mkdir', iwr: 'invoke-webrequest', irm: 'invoke-restmethod', iex: 'invoke-expression', saps: 'start-process', start: 'start-process',
  kill: 'stop-process', spps: 'stop-process', cd: 'set-location', sl: 'set-location', chdir: 'set-location', pushd: 'set-location', 'push-location': 'set-location', popd: 'pop-location', pwd: 'get-location', gl: 'get-location', sls: 'select-string', where: 'where-object', '?': 'where-object', foreach: 'foreach-object', '%': 'foreach-object',
  gps: 'get-process', ps: 'get-process', gcm: 'get-command', echo: 'write-output', write: 'write-output', sleep: 'start-sleep', select: 'select-object', sort: 'sort-object', measure: 'measure-object', group: 'group-object', ft: 'format-table', fl: 'format-list', gi: 'get-item', sp: 'set-itemproperty', gp: 'get-itemproperty',
};

// ------------------------------------------------------------- cmd and Windows

const slash = (w) => /^\/[a-z-]/i.test(w.text);
const past = (a) => a.filter((w) => !slash(w));
const asks = (a, letter) => a.some((w) => w.text.toLowerCase() === `/${letter}`);
const CMD = {
  del: (a, E) => [deletes(past(a), E), ...(asks(a, 's') ? [step('Does the same in every folder below that', ['delete'])] : [])],
  rd: (a, E) => (asks(a, 's') ? deletes(past(a), E, { folders: true }) : step(`Deletes ${names(things(past(a), E, true))}, only if it is empty`)),
  copy: (a, E) => carries('Copies', past(a), E), xcopy: (a, E) => carries('Copies', past(a), E), move: (a, E) => carries('Moves', past(a), E),
  robocopy: (a, E) => [carries('Copies', past(a).slice(0, 2), E), ...(a.some((w) => /^\/(mir|purge|mov|move)$/i.test(w.text)) ? [step('Deletes files that are not in the copy, or the originals', ['delete'], FOREVER)] : [])],
  ren: (a, E) => (a.length === 2 ? step(`Renames ${thing(a[0], E).said} to ${q(a[1].text)}`) : null),
  md: (a, E, x) => RULES.mkdir(a, E, x), type: (a, E) => reads(a, E), dir: (a, E) => step(lists(past(a), E)), cd: (a, E, x) => (past(a).length ? RULES.cd(past(a), E, x) : step('Shows which folder it is in')),
  findstr: (a, E, x) => { const [what, ...files] = past(a); return what ? searches([{ text: '-e' }, what, ...files], E, x) : null; },
  set: (a, E) => (a.length ? assigns(a[0].text.replace(/^path=/i, 'PATH='), E) : RULES.printenv()), echo: says('Prints text'), pause: quiet, cls: quiet, title: quiet, timeout: says('Waits a while'), ver: says('Shows the Windows version'),
  attrib: (a, E) => step(`Changes how ${names(things(past(a).filter((w) => !/^[+-]/.test(w.text)), E)) || 'files'} can be used or seen`),
};
Object.assign(CMD, { erase: CMD.del, rmdir: CMD.rd, rename: CMD.ren, mkdir: CMD.md, chdir: CMD.cd, pushd: CMD.cd });
const WINDOWS = {
  robocopy: CMD.robocopy, xcopy: CMD.xcopy, findstr: CMD.findstr, attrib: CMD.attrib,
  reg: (a) => { const verb = (a[0]?.text || '').toLowerCase(); return /^(query|export)$/.test(verb) ? step('Reads Windows settings') : step(`${verb === 'delete' ? 'Deletes' : 'Changes'} the Windows setting ${q(a[1]?.text || '')}`, ['system', ...(verb === 'delete' ? ['delete'] : [])], 'It is outside this project.'); },
  schtasks: (a) => (asks(a, 'query') ? step('Lists the commands set to run by themselves') : cannot('Changes which commands Windows runs by itself', 'Conn cannot tell which.', ['system'])),
  taskkill: (a) => step(`Stops the running program ${qs(a.filter((w, i) => /^\/(im|pid)$/i.test(a[i - 1]?.text)).map((w) => w.text))}`, [], LOST_WORK),
  tasklist: says('Lists the programs that are running'), ipconfig: says('Shows or resets this computer’s network settings'), systeminfo: says('Shows details about this computer'), where: (a) => step(finds(a)),
  icacls: (a, E) => step(`Shows or changes who can use ${a[0] ? thing(a[0], E).said : 'a file'}`, ['system']), takeown: says('Takes ownership of files', ['system']), bcdedit: says('Changes how Windows starts', ['system']),
  net: (a) => cannot(`Works on Windows accounts or services (${q(past(a).slice(0, 2).map((w) => w.text).join(' '))})`, 'Conn cannot tell what the effect is.', ['system']), sc: () => cannot('Works on Windows services', 'Conn cannot tell how.', ['system']), vssadmin: () => cannot('Works on Windows backups', 'Conn cannot tell how.', ['system']),
  certutil: (a, E) => { const u = a.find((w) => /^https?:/i.test(w.text)); return u ? [step(`Downloads from ${site(u.text).said}`), ...(a[a.length - 1] !== u ? saves(a[a.length - 1], E) : [])] : cannot('Works on certificates, or converts files'); },
};

module.exports = { RULES, LOOKS, FILTERS, TOOLS, POWERSHELL, PS_ALIAS, CMD, WINDOWS, bare, filter, tool, download, needs };
