'use strict';
/* The words an approval card is written in: names from a command made safe to
   show, places said the way a person knows them, and the sentences several
   rules in explain-command.js share.

   `E` is what is around the command: its shell, the folder it is in, the
   project, the home folder, and ways to look something up. */

// What a person should notice, and how a card names it. A step may also be 'unknown'.
const KINDS = Object.freeze({
  delete: 'Deletes', overwrite: 'Overwrites', send: 'Sends data out', download: 'Runs downloaded code',
  admin: 'Admin rights', outside: 'Outside this project', history: 'Changes git history', system: 'Affects this computer',
});
const CANNOT = 'Conn cannot tell what it does.';
const FOREVER = 'This cannot be undone.';

// ------------------------------------------------------------- names

// Letters that draw nothing, or turn the ones after them round, are shown.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;
const clean = (s) => String(s).replace(/\s+/g, ' ').replace(HIDDEN, '\ufffd').trim();
const clip = (s, max = 60) => (s.length > max ? `${s.slice(0, max - 21)}…${s.slice(-20)}` : s);
// A name from the command, in quotes when it could be read as Conn's own words.
const q = (s, max) => {
  const t = clip(clean(s), max);
  return /^[\w@./~:+\\$*?=%#&-]+$/.test(t) ? t : `“${t}”`;
};
const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
const some = (list, most = 4) => and(list.length > most ? [...list.slice(0, most - 1), `${list.length - most + 1} more`] : list);
const low = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const up = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* One step. A step that says one short thing and flags nothing keeps its
   `phrase`, so a pipe of them can be said in one sentence. */
const step = (phrase, kinds = [], ...more) => {
  const extra = more.filter(Boolean);
  return { text: [`${phrase}.`, ...extra].join(' '), kinds, ...(!kinds.length && !extra.length && { phrase }) };
};
const cannot = (phrase, more = CANNOT, kinds = []) => ({ text: `${phrase}. ${more}`, kinds: [...kinds, 'unknown'] });
const one = (r) => (r ? [r].flat() : []);

// ------------------------------------------------------------- places

const slashes = (p) => p.replaceAll('\\', '/');
const rooted = (p) => /^(\/|[A-Za-z]:(\/|$))/.test(p);
function join(base, p) {
  const full = rooted(p) ? p : `${base}/${p}`;
  const drive = /^[A-Za-z]:/.exec(full)?.[0] || '';
  const out = [];
  for (const part of full.slice(drive.length).split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return `${drive}/${out.join('/')}`;
}
const TEMP = /^(\/tmp|\/var\/tmp|\/private\/tmp|\/var\/folders|\/private\/var\/folders)(\/|$)/;
const NOWHERE = /^(\/dev\/(null|zero|stdout|stderr|stdin|tty|fd\/\d+)|nul|\$null)$/i;

/* Where a file is: how to say it, and whether that is outside the project.
   `at` is null when only running the command would tell. */
function place(arg, E) {
  const said = arg.ran && arg.text === '$(…)' ? 'whatever the step before gives' : q(arg.text);
  if (E.far) return { said, at: null };
  let text = E.win ? slashes(arg.text) : arg.text;
  if (E.win && E.shell === 'bash') text = text.replace(/^\/([a-z])(?=\/|$)/i, '$1:');
  if (E.win && text.startsWith('//')) return { said, at: text, outside: true };
  if (arg.open || (!rooted(text) && text.startsWith('~'))) return { said, at: null, open: true };
  if (!rooted(text) && !E.cwd) return { said: /^\.?$/.test(text) ? 'the folder' : said, at: null, open: true, adrift: true };
  const at = join(E.cwd || '/', text);
  const same = (p) => (E.win ? p.toLowerCase() : p);
  const within = (dir) => dir && (same(at) === same(dir) || same(at).startsWith(`${same(dir).replace(/\/$/, '')}/`));
  const show = (p) => q(E.win ? p.replaceAll('/', '\\') : p);
  if (within(E.project)) {
    const whole = same(at) === same(E.project);
    return { said: whole ? 'this project’s folder' : show(at.slice(E.project.replace(/\/$/, '').length + 1)), at, whole };
  }
  const outside = !TEMP.test(at) && !NOWHERE.test(at);
  if (/^([A-Za-z]:)?\/$/.test(at)) return { said: 'the whole disk', at, outside, whole: true };
  if (E.home && same(at) === same(E.home)) return { said: 'your home folder', at, outside, whole: true };
  return { said: show(within(E.home) ? `~${at.slice(E.home.length)}` : at), at, outside };
}

const kindOf = (p, E) => (p.at && !E.far ? E.stat(p.at) : null);

// "the folder build", "every file matching *.log", "everything in src".
function thing(arg, E, folders = false) {
  if (arg.each) return { said: `each of ${some(arg.each)}`, open: true };
  if (arg.text === '{}') return { said: 'each of the files it finds', open: true };
  const p = place(arg, E);
  if (arg.glob && !arg.open) {
    const last = /[^\\/]*$/.exec(arg.text)[0];
    if (/^\*(\.\*)?$/.test(last)) {
      const dir = place({ text: arg.text.slice(0, arg.text.length - last.length) || '.' }, E);
      return { ...dir, said: `everything in ${dir.said}`, all: true };
    }
    return { ...p, said: `every ${folders ? 'file or folder' : 'file'} matching ${p.said}`, all: true };
  }
  if (p.whole) return { ...p, folder: true };
  const is = kindOf(p, E);
  if (is === 'dir') return { ...p, said: `the folder ${p.said}`, folder: true };
  if (is === 'file') return { ...p, said: `the file ${p.said}` };
  if (p.open) return { ...p, folder: folders };
  return { ...p, said: `the ${folders ? 'folder' : 'file'} ${p.said}`, folder: folders };
}
// The ones that matter most come first, since a long list is cut.
const rank = (p) => (p.whole || (p.all && p.outside) ? 2 : 0) + (p.outside ? 1 : 0);
const things = (args, E, folders) => args.map((a) => thing(a, E, folders)).sort((a, b) => rank(b) - rank(a));
const away = (list) => list.some((p) => p.outside);
const awayKind = (list) => (away(list) ? ['outside'] : []);
function awayNote(list) {
  const out = list.filter((p) => p.outside);
  if (!out.length) return '';
  if (out.length === list.length) return `${out.length < 2 ? 'It is' : 'They are'} outside this project.`;
  return `${up(names(out))} ${out.length < 2 ? 'is' : 'are'} outside this project.`;
}
const names = (list) => some(list.map((p) => p.said));

// ------------------------------------------------------------- shared sentences

function deletes(args, E, { folders = false, note = FOREVER } = {}) {
  if (!args.length) return cannot('Deletes files', 'Conn cannot tell which.', ['delete']);
  const list = things(args, E, folders);
  const inside = folders && list.some((p) => p.folder);
  if (list.some((p) => p.adrift)) return cannot(`Deletes ${names(list)}`, 'Conn cannot tell which folder it will be in.', ['delete', ...awayKind(list)]);
  return step(`Deletes ${names(list)}${inside ? ` and everything in ${list.length > 1 ? 'them' : 'it'}` : ''}`, ['delete', ...awayKind(list)], awayNote(list), note);
}

function reads(args, E, verb = 'Reads') {
  const list = things(args, E);
  return step(`${verb} ${names(list)}`, awayKind(list), awayNote(list));
}

function writes(arg, E, { add = false, what = 'the result' } = {}) {
  if (NOWHERE.test(arg.text) || (E.shell === 'powershell' && /^null$/i.test(arg.only || ''))) return null;
  if (/^\/dev\/(tcp|udp)\//.test(arg.text)) return cannot(`Opens a network connection to ${q(arg.text.split('/').slice(3).join(':'))}`, 'Conn cannot tell what is sent.', ['send']);
  if (/^(\/dev\/|\\\\\.\\)/.test(arg.text)) return step(`Writes straight onto the device ${q(arg.text)}`, ['overwrite', 'system'], 'That can erase a whole disk.');
  const p = place(arg, E);
  const is = kindOf(p, E);
  const out = awayKind([p]);
  const note = awayNote([p]);
  if (what === null) return is === null && p.at && E.knows ? step(`Creates the empty file ${p.said}`, out, note) : step(`Empties ${thing(arg, E).said}`, ['overwrite', ...out], note);
  if (add) return step(`Adds ${what} to the end of ${thing(arg, E).said}`, out, note);
  if (is === null && p.at && E.knows) return step(`Creates the file ${p.said}${what === 'text' ? '' : ` with ${what}`}`, out, note);
  return step(`Writes ${what} to ${thing(arg, E).said}`, ['overwrite', ...out], note, is === 'file' ? 'What is in it now is replaced.' : 'If it exists, what is in it is replaced.');
}

// Copying and moving: what is already at the other end is replaced.
function carries(verb, args, E) {
  if (args.length < 2) return cannot(`${verb} files`, 'Conn cannot tell which.');
  const last = args[args.length - 1];
  const to = thing(last, E);
  const from = things(args.slice(0, -1), E);
  const lost = kindOf(to, E) === 'file';
  return step(`${verb} ${names(from)} to ${to.folder || lost ? to.said : place(last, E).said}`,
    [...(lost ? ['overwrite'] : []), ...awayKind([...from, to])],
    awayNote([...from, to]), lost && 'What is there now is replaced.');
}

function unpacks(file, into, E) {
  const p = into ? place(into, E) : null;
  return step(`Unpacks ${file && file.text !== '-' ? thing(file, E).said : 'an archive'} into ${p ? p.said : 'the current folder'}`, ['overwrite', ...awayKind(p ? [p] : [])], p && awayNote([p]), 'Files with the same names are replaced.');
}

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])$/i;
// The website an address goes to. What comes before an @ is not it.
function site(text) {
  const m = /^(?:([a-z][\w+.-]*):\/\/)?(?:[^@/?#\\]*@)?(\[[\d:a-f]+\]|[^:/?#\\]+)(:\d+)?(?=[/?#\\]|$)/i.exec(text);
  if (!m) return { said: 'an address Conn cannot read', host: '' };
  const host = m[2].toLowerCase();
  const local = LOCAL.test(host);
  return { host, local, said: local ? `this computer (${host}${m[3] || ''})` : q(host + (m[3] || '')), file: m[1]?.toLowerCase() === 'file' };
}

const installs = (list, where, from = 'the internet') => (list.length
  ? `Downloads ${some(list.map((n) => q(n)))} from ${from} and installs ${list.length > 1 ? 'them' : 'it'} ${where}`
  : `Downloads packages from ${from} and installs them ${where}`);

module.exports = {
  KINDS, CANNOT, FOREVER, NOWHERE, clean, clip, q, and, some, low, up, step, cannot, one, slashes, join, place, kindOf, thing, things,
  away, awayKind, awayNote, names, deletes, reads, writes, carries, unpacks, site, installs,
};
