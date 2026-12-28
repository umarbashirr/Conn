'use strict';
/* A shell command as the steps it is made of, for the sentences an approval
   card says about it (explain-command.js). Three readers, one for each shell an
   agent may be handed, and one shape out:

     list   [{ link, bg, pipe }]        link is how it follows the last: '' ; && ||
     pipe   [stage]                     joined by |
     stage  { words, sets, files, texts }   a command; or { group, own } in brackets;
            or { each, over } the head of a for loop; or { makes } a new command
     word   [part]                      { lit }, { name } a variable, { run } commands
                                        whose output goes there (a list, or their text),
                                        { block } a script block's text

   Reading strictly is the point: whatever a reader is not sure of throws
   Unreadable, and the card says so rather than leave a part out. This is not
   the reader Auto judges by (main/command-risk.js), which never gives up. */

class Unreadable extends Error {}

// Stand for an unquoted { , } so that a quoted one is never expanded.
const OPEN = '\uE000';
const COMMA = '\uE001';
const SHUT = '\uE002';
const MARKS = /[\uE000-\uE002]/;
const BLANK = /[ \t]/;

const newStage = () => ({ words: [], sets: [], files: [], texts: [] });

/* A word being put together: letters join the last literal, and `bare` says
   some of it was outside quotes. */
class Word {
  constructor() { this.parts = []; this.quoted = false; this.glob = false; this.started = false; }

  add(text) {
    this.started = true;
    const last = this.parts[this.parts.length - 1];
    if (last && last.lit !== undefined) last.lit += text;
    else this.parts.push({ lit: text });
  }

  put(part) { this.started = true; this.parts.push(part); }

  // The word as typed when it is only plain letters, else null.
  get plain() {
    if (this.quoted || this.parts.length > 1) return null;
    return this.parts.length && this.parts[0].lit !== undefined ? this.parts[0].lit : null;
  }
}

// What the readers share: the list being built and how its pieces close.
class Reader {
  constructor(text) {
    if (MARKS.test(text) || text.includes('\0')) throw new Unreadable('odd characters');
    this.s = text;
    this.i = 0;
  }

  open() {
    const frame = { list: [], pipe: [], stage: newStage(), link: '', into: null, loop: 0 };
    return frame;
  }

  used(f) { const { stage: t } = f; return t.words.length || t.sets.length || t.files.length || t.texts.length || t.group || t.each || t.makes; }

  endStage(f) {
    if (f.into) throw new Unreadable('a redirect to nowhere');
    if (this.used(f)) f.pipe.push(f.stage);
    f.stage = newStage();
  }

  // Whether a step is still to come: after a | or an &&, the line may end first.
  hangs(f) { return !this.used(f) && (f.pipe.length > 0 || f.link.length > 1); }

  endLine(f, link, bg = false) {
    if (this.hangs(f)) throw new Unreadable('a step that is not there');
    this.endStage(f);
    if (f.pipe.length) f.list.push({ link: f.link, bg, pipe: f.pipe, loop: f.loop > 0 });
    f.pipe = [];
    f.link = link;
  }

  take(f, word) {
    if (!word.started) return;
    if (f.into) { f.stage.files.push({ op: f.into, word }); f.into = null; return; }
    f.stage.words.push(word);
  }
}

// ---------------------------------------------------------------- bash

const ANSI = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

class Bash extends Reader {
  // $'…', whose escapes can spell anything.
  ansi(word) {
    const { s } = this;
    let out = '';
    for (this.i++; ; this.i++) {
      if (this.i >= s.length) throw new Unreadable('an open quote');
      const c = s[this.i];
      if (c === "'") break;
      if (c !== '\\') { out += c; continue; }
      const m = /^\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|([ntrabeEfv\\'"?]))/.exec(s.slice(this.i, this.i + 11));
      if (!m) throw new Unreadable('an escape');
      const code = m[1] || m[2] || m[3] ? parseInt(m[1] || m[2] || m[3], 16) : m[4] ? parseInt(m[4], 8) : -1;
      if (code > 0x10ffff || code === 0) throw new Unreadable('an escape');
      out += code < 0 ? ANSI[m[5]] : String.fromCodePoint(code);
      this.i += m[0].length - 1;
    }
    word.add(out);
    word.quoted = true;
  }

  /* The text of a sum or a ${…} up to the bracket that closes the one just
     passed, leaving `i` on it. */
  upTo(close) {
    const { s } = this;
    const from = this.i;
    const open = close === ')' ? '(' : '{';
    let depth = 1;
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '\\') { this.i++; continue; }
      if (c === '<' && s[this.i + 1] === '<' && s[this.i + 2] !== '<' && close === ')') throw new Unreadable('text inside a command inside a command');
      if (c === "'") { this.i = s.indexOf("'", this.i + 1); if (this.i < 0) throw new Unreadable('an open quote'); continue; }
      if (c === '"') { this.i++; this.quotes(new Word()); continue; }
      if (c === '`') { this.ticks(); continue; }
      // Reading a comment as a command, or the other way round, moves the end.
      if (c === '#' && /[\s;|&(]/.test(s[this.i - 1] || ' ') && close === ')') throw new Unreadable('a comment inside a command');
      if (c === open) depth++;
      else if (c === close && --depth === 0) return s.slice(from, this.i);
    }
    throw new Unreadable('an open bracket');
  }

  ticks() {
    const { s } = this;
    let out = '';
    for (this.i++; this.i < s.length; this.i++) {
      if (s[this.i] === '`') return out;
      if (s[this.i] === '\\' && /[`\\$]/.test(s[this.i + 1] || '')) this.i++;
      out += s[this.i];
    }
    throw new Unreadable('an open quote');
  }

  // At a $: a variable, a command's output, or just a dollar.
  dollar(word) {
    const { s } = this;
    const next = s[this.i + 1];
    if (next === '(') {
      this.i += 2;
      if (s[this.i] === '(') {
        const sum = this.upTo(')');
        for (const run of runsIn(sum)) word.put({ run });
        word.put({ name: '((…))', sum: true });
        return;
      }
      word.put({ run: this.list(')') });
      return;
    }
    if (next === '{') {
      this.i += 2;
      const inner = this.upTo('}');
      for (const run of runsIn(inner)) word.put({ run });
      word.put({ name: inner });
      return;
    }
    const m = /^(?:[A-Za-z_]\w*|[0-9@*#?$!-])/.exec(s.slice(this.i + 1, this.i + 80));
    if (!m) { word.add('$'); return; }
    word.put({ name: m[0] });
    this.i += m[0].length;
  }

  // Inside double quotes, leaving `i` on the closing one.
  quotes(word) {
    const { s } = this;
    word.quoted = true;
    word.add('');
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '"') return;
      if (c === '\\') {
        const n = s[++this.i];
        if (n === '\n') continue;
        word.add(/[$`"\\]/.test(n || '') ? n : `\\${n ?? ''}`);
      } else if (c === '`') word.put({ run: this.ticks() });
      else if (c === '$') this.dollar(word);
      else word.add(c);
    }
    throw new Unreadable('an open quote');
  }

  // The lines of each here document whose start was on the line just ended.
  docs(waiting) {
    const { s } = this;
    for (const d of waiting.splice(0)) {
      const body = [];
      let shut = false;
      while (this.i < s.length) {
        const end = s.indexOf('\n', this.i);
        const row = s.slice(this.i, end < 0 ? s.length : end);
        this.i = end < 0 ? s.length : end + 1;
        if ((d.tabs ? row.replace(/^\t+/, '') : row) === d.until) { shut = true; break; }
        body.push(row);
      }
      if (!shut) throw new Unreadable('text with no end');
      const text = body.join('\n');
      d.stage.texts.push({ text, runs: d.plain ? [] : runsIn(text), fixed: d.plain || !/[$`]/.test(text) });
    }
  }

  list(close = '') {
    const { s } = this;
    const f = this.open();
    let word = new Word();
    const waiting = [];
    let inDoc = null;
    const endWord = () => {
      if (inDoc && word.started) {
        if (word.parts.some((p) => p.lit === undefined)) throw new Unreadable('text with an end nobody can read');
        waiting.push({ stage: f.stage, until: word.parts.map((p) => p.lit).join(''), plain: word.quoted, tabs: inDoc.tabs });
        inDoc = null;
        word = new Word();
        return;
      }
      if (word.started) this.word(f, word);
      word = new Word();
    };
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (BLANK.test(c)) { endWord(); continue; }
      if (c === '\\') {
        if (s[this.i + 1] === '\n') { this.i++; continue; }
        if (this.i + 1 >= s.length) throw new Unreadable('an open escape');
        word.add(s[++this.i]);
        word.quoted = true;
        continue;
      }
      if (c === "'") {
        const end = s.indexOf("'", this.i + 1);
        if (end < 0) throw new Unreadable('an open quote');
        word.add(s.slice(this.i + 1, end));
        word.quoted = true;
        this.i = end;
        continue;
      }
      if (c === '"') { this.i++; this.quotes(word); continue; }
      if (c === '`') { word.put({ run: this.ticks() }); word.bare = true; continue; }
      if (c === '$') {
        if (s[this.i + 1] === "'") { this.i++; this.ansi(word); continue; }
        if (s[this.i + 1] === '"') { this.i += 2; this.quotes(word); continue; }
        this.dollar(word);
        word.bare = true;
        continue;
      }
      if (c === '#' && !word.started) {
        const end = s.indexOf('\n', this.i);
        this.i = (end < 0 ? s.length : end) - 1;
        continue;
      }
      if (c === '\n') {
        endWord();
        if (inDoc) throw new Unreadable('text with no name');
        if (!this.hangs(f)) this.endLine(f, ';');
        this.i++;
        this.docs(waiting);
        this.i--;
        continue;
      }
      if ((c === '<' || c === '>') && s[this.i + 1] === '(') {
        this.i += 2;
        word.put({ run: this.list(')') });
        word.bare = true;
        continue;
      }
      if (c === '<' || c === '>' || (c === '&' && s[this.i + 1] === '>')) {
        if (word.started && /^\d+$/.test(word.plain || '')) word = new Word();
        endWord();
        const op = /^(<<<|<<-|<<|<>|<&|<|&>>|&>|>>|>\||>&|>)/.exec(s.slice(this.i, this.i + 3))[0];
        this.i += op.length - 1;
        if (f.into || inDoc) throw new Unreadable('a redirect to nowhere');
        if (op === '<<' || op === '<<-') inDoc = { tabs: op === '<<-' };
        else if ((op === '>&' || op === '<&') && /^[ \t]*(\d+-?|-)(?=[\s;|&)]|$)/.test(s.slice(this.i + 1, this.i + 20))) this.i += /^[ \t]*[\d-]+/.exec(s.slice(this.i + 1, this.i + 20))[0].length;
        else f.into = op === '<<<' ? 'text' : op.includes('>>') ? 'add' : op.includes('>') ? 'write' : 'read';
        continue;
      }
      if (c === '(') {
        // name() { … } makes a command; a=( … ) makes a list.
        if (word.started) {
          const said = word.plain || '';
          if (/^\w+\+?=$/.test(said)) {
            this.i++;
            const inner = this.upTo(')');
            for (const run of runsIn(inner)) word.put({ run });
            word.put({ name: 'a list' });
            continue;
          }
          const made = /^\(\s*\)/.exec(s.slice(this.i));
          if (!made || !said || f.stage.words.length) throw new Unreadable('a bracket');
          this.i += made[0].length - 1;
          f.stage.makes = said;
          word = new Word();
          this.endLine(f, ';');
          continue;
        }
        if (this.used(f)) throw new Unreadable('a bracket');
        if (s[this.i + 1] === '(') {
          this.i++;
          const from = ++this.i;
          const sum = this.upTo(')');
          if (s[++this.i] !== ')') throw new Unreadable('a sum');
          word.put({ lit: 'test' });
          f.stage.words.push(word);
          word = new Word();
          for (const run of runsIn(sum)) { const w = new Word(); w.put({ run }); f.stage.words.push(w); }
          if (from > s.length) throw new Unreadable('a sum');
          continue;
        }
        this.i++;
        f.stage.group = this.list(')');
        f.stage.own = true;
        continue;
      }
      if (c === ')') {
        endWord();
        if (close !== ')') throw new Unreadable('a bracket');
        this.endLine(f, ';');
        if (waiting.length || f.loop) throw new Unreadable('a bracket');
        return f.list;
      }
      if (c === '|' || c === '&' || c === ';') {
        endWord();
        if (inDoc) throw new Unreadable('text with no name');
        const two = s.slice(this.i, this.i + 2);
        if (two === ';;') throw new Unreadable('a case');
        if (two === '&&' || two === '||') { this.i++; this.endLine(f, two); } else if (c === '|') { if (two === '|&') this.i++; if (!this.used(f)) throw new Unreadable('an empty step'); this.endStage(f); } else this.endLine(f, ';', c === '&');
        continue;
      }
      if (f.stage.group) throw new Unreadable('a word after a bracket');
      if (c === '*' || c === '?' || c === '[') word.glob = true;
      word.add(c === '{' ? OPEN : c === ',' ? COMMA : c === '}' ? SHUT : c);
    }
    endWord();
    if (close || inDoc || waiting.length) throw new Unreadable('an open bracket');
    this.endLine(f, ';');
    if (f.loop) throw new Unreadable('an open loop');
    return f.list;
  }

  /* A word, once its end is seen. At the start of a command it may be the
     shell's own: those only say when the steps around them run, and every
     step is named either way. */
  word(f, word) {
    const t = f.stage;
    const said = word.plain?.replaceAll(OPEN, '{').replaceAll(COMMA, ',').replaceAll(SHUT, '}');
    if (t.group && !f.into) throw new Unreadable('a word after a bracket');
    if (!f.into && !t.words.length && !t.each) {
      if (/^(if|while|until|\{)$/.test(said)) { if (t.sets.length || t.files.length) throw new Unreadable('a loop'); f.loop++; return; }
      if (/^(then|else|elif|do|!|time)$/.test(said)) return;
      if (/^(fi|done|\})$/.test(said)) { f.loop--; if (f.loop < 0) throw new Unreadable('a loop'); return; }
      if (/^(case|select|function|coproc|esac|in)$/.test(said)) throw new Unreadable(said);
      if (said === 'for') { f.loop++; t.each = true; t.over = []; return; }
      if (said === '[[') { this.test(f); return; }
      const lit = word.parts[0]?.lit;
      const set = lit !== undefined && /^([A-Za-z_]\w*)(\[[^\]]*\])?(\+?)=/.exec(lit);
      if (set && !(word.quoted && lit.length < set[0].length)) {
        const value = new Word();
        Object.assign(value, { quoted: word.quoted, bare: word.bare, glob: word.glob, started: true, parts: [{ lit: lit.slice(set[0].length) }, ...word.parts.slice(1)] });
        t.sets.push({ name: set[1], value, whole: !set[2] && !set[3] });
        return;
      }
    }
    if (t.each) {
      if (f.into) throw new Unreadable('a loop');
      if (t.each === true) { if (!/^[A-Za-z_]\w*$/.test(said || '')) throw new Unreadable('a loop'); t.each = said; return; }
      if (!t.in) { if (said !== 'in') throw new Unreadable('a loop'); t.in = true; return; }
      t.over.push(word);
      return;
    }
    this.take(f, word);
  }

  // [[ … ]] asks a question and changes nothing, but may run a command to ask it.
  test(f) {
    const end = this.s.indexOf(' ]]', this.i);
    if (end < 0) throw new Unreadable('a test');
    const inner = this.s.slice(this.i, end);
    const w = new Word();
    w.add('test');
    f.stage.words.push(w);
    for (const run of runsIn(inner)) { const r = new Word(); r.put({ run }); f.stage.words.push(r); }
    this.i = end + 2;
  }
}

/* The commands run to fill in a stretch of text that is not itself a command:
   a here document, a sum, a ${…}. */
function runsIn(text) {
  const out = [];
  const r = new Bash(text);
  for (; r.i < text.length; r.i++) {
    const c = text[r.i];
    if (c === '\\') { r.i++; continue; }
    const w = new Word();
    if (c === '`') w.put({ run: r.ticks() });
    else if (c === '$') r.dollar(w);
    else if ((c === '<' || c === '>') && text[r.i + 1] === '(') { r.i += 2; w.put({ run: r.list(')') }); }
    for (const p of w.parts) if (p.run !== undefined) out.push(p.run);
  }
  return out;
}

// ---------------------------------------------------------------- PowerShell

class Power extends Reader {
  // The text up to the bracket that closes the one just passed.
  upTo(close) {
    const { s } = this;
    const from = this.i;
    const open = close === ')' ? '(' : '{';
    let depth = 1;
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '`') { this.i++; continue; }
      if (c === '#' || (c === '@' && /['"]/.test(s[this.i + 1] || ''))) throw new Unreadable('text inside a block');
      if (c === "'") { this.i = s.indexOf("'", this.i + 1); if (this.i < 0) throw new Unreadable('an open quote'); continue; }
      if (c === '"') { this.i++; this.quotes(new Word()); continue; }
      if (c === open) depth++;
      else if (c === close && --depth === 0) return s.slice(from, this.i);
    }
    throw new Unreadable('an open bracket');
  }

  dollar(word) {
    const { s } = this;
    if (s[this.i + 1] === '(') { this.i += 2; word.put({ run: this.upTo(')') }); return; }
    if (s[this.i + 1] === '{') { this.i += 2; word.put({ name: this.upTo('}') }); return; }
    const m = /^(?:[A-Za-z_]\w*(?::[A-Za-z_]\w*)?|[?$^])/.exec(s.slice(this.i + 1, this.i + 120));
    if (!m) { word.add('$'); return; }
    this.i += m[0].length;
    word.put({ name: m[0] });
  }

  quotes(word) {
    const { s } = this;
    word.quoted = true;
    word.add('');
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '"' || c === '\u201c' || c === '\u201d') { if (s[this.i + 1] === '"') { word.add('"'); this.i++; continue; } return; }
      if (c === '`') word.add(s[++this.i] ?? '');
      else if (c === '$') this.dollar(word);
      else word.add(c);
    }
    throw new Unreadable('an open quote');
  }

  list() {
    const { s } = this;
    const f = this.open();
    let word = new Word();
    const endWord = () => { if (word.started) this.word(f, word); word = new Word(); };
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (BLANK.test(c) || c === '\r') { endWord(); continue; }
      if (c === '`') {
        if (/^\r?\n/.test(s.slice(this.i + 1, this.i + 3))) { this.i += s[this.i + 1] === '\r' ? 2 : 1; continue; }
        word.add(s[++this.i] ?? '');
        continue;
      }
      // PowerShell also takes the curly quotes a page or a document has.
      if (/[\u2018\u2019\u201a\u201b\u201c\u201d\u201e]/.test(c)) throw new Unreadable('a curly quote');
      if (c === '@' && /^@(['"])[ \t]*\r?\n/.test(s.slice(this.i, this.i + 80))) {
        const q = s[this.i + 1];
        const from = s.indexOf('\n', this.i) + 1;
        const end = s.indexOf(`\n${q}@`, from - 1);
        if (end < 0) throw new Unreadable('text with no end');
        const text = s.slice(from, Math.max(from, end));
        if (q === '"' && /[$`]/.test(text)) throw new Unreadable('text that is filled in');
        word.add(text);
        word.quoted = true;
        this.i = end + 2;
        continue;
      }
      if (c === "'") {
        let from = this.i + 1;
        let text = '';
        for (;;) {
          const end = s.indexOf("'", from);
          if (end < 0) throw new Unreadable('an open quote');
          text += s.slice(from, end);
          if (s[end + 1] === "'") { text += "'"; from = end + 2; continue; }
          this.i = end;
          break;
        }
        word.add(text);
        word.quoted = true;
        continue;
      }
      if (c === '"') { this.i++; this.quotes(word); continue; }
      if (c === '$') { this.dollar(word); word.bare = true; continue; }
      if (c === '#' && !word.started) {
        const end = s.indexOf('\n', this.i);
        this.i = (end < 0 ? s.length : end) - 1;
        continue;
      }
      if (c === '<') throw new Unreadable('a comment');
      if (c === '>') {
        if (/^[\d*]$/.test(word.plain || '')) word = new Word();
        endWord();
        const op = /^>>?(&\d)?/.exec(s.slice(this.i, this.i + 4))[0];
        this.i += op.length - 1;
        if (!op.includes('&')) { if (f.into) throw new Unreadable('a redirect to nowhere'); f.into = op === '>>' ? 'add' : 'write'; }
        continue;
      }
      if (c === '(' || (c === '@' && /[({]/.test(s[this.i + 1] || ''))) {
        const block = c === '@' && s[this.i + 1] === '{';
        // $x.Run( … ) and [Type]::Run( … ) are code, not commands.
        if (word.started) { word.put({ code: true }); word.code = true; }
        this.i += c === '@' ? 2 : 1;
        const inner = this.upTo(block ? '}' : ')');
        if (block) word.put({ name: 'a table' });
        else word.put({ run: inner });
        word.bare = true;
        continue;
      }
      if (c === '{') {
        endWord();
        this.i++;
        const w = new Word();
        w.put({ block: this.upTo('}') });
        this.word(f, w);
        continue;
      }
      if (c === ')' || c === '}') throw new Unreadable('a bracket');
      if (c === ',') { endWord(); continue; }
      if (c === '\n' || c === ';' || c === '|' || c === '&') {
        endWord();
        const two = s.slice(this.i, this.i + 2);
        if (two === '&&' || two === '||') { this.i++; this.endLine(f, two); } else if (c === '|') { if (!this.used(f)) throw new Unreadable('an empty step'); this.endStage(f); while (/\s/.test(s[this.i + 1] || '')) this.i++; } else if (c === '&') {
          // Before a command it runs what follows; after one, in the background.
          if (this.used(f)) this.endLine(f, ';', true);
          else { word.add('&'); endWord(); }
        } else if (c !== '\n' || !this.hangs(f)) this.endLine(f, ';');
        continue;
      }
      if (c === '*' || c === '?') word.glob = true;
      word.add(c);
    }
    endWord();
    this.endLine(f, ';');
    return f.list;
  }

  word(f, word) {
    const t = f.stage;
    if (!f.into && !t.words.length && /^(if|else|elseif|for|foreach|while|do|switch|function|filter|class|try|catch|finally|trap|param|begin|process|end|return|throw|data|using|workflow|configuration|enum)$/i.test(word.plain || '')) throw new Unreadable(word.plain);
    if (word.plain === '--%') throw new Unreadable('--%');
    this.take(f, word);
  }
}

// ---------------------------------------------------------------- cmd

class Cmd extends Reader {
  list(close = '') {
    const { s } = this;
    const f = this.open();
    let word = new Word();
    const endWord = () => {
      if (word.started) {
        if (!f.into && !f.stage.words.length && /^(if|for|setlocal|goto|rem|::.*|:.*)$/i.test(word.plain || '')) throw new Unreadable(word.plain);
        this.take(f, word);
      }
      word = new Word();
    };
    let quoted = false;
    for (; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '%' || c === '!') {
        const m = c === '%' ? /^%([^%\s:]+)(:[^%]*)?%/.exec(s.slice(this.i, this.i + 120)) : /^!([^!\s]+)!/.exec(s.slice(this.i, this.i + 120));
        if (m) { word.put({ name: m[2] ? `${m[1]}${m[2]}` : m[1] }); word.bare = true; this.i += m[0].length - 1; continue; }
      }
      if (c === '"') { quoted = !quoted; word.add(''); word.quoted = true; continue; }
      if (c === '\n') { if (quoted) throw new Unreadable('an open quote'); endWord(); this.endLine(f, ';'); continue; }
      if (quoted) { word.add(c); continue; }
      if (c === '^') { this.i++; if (s[this.i] === '\r') this.i++; if (s[this.i] !== '\n') word.add(s[this.i] ?? ''); continue; }
      if (BLANK.test(c) || c === '\r' || c === ',' || c === ';' || c === '=') { if (c === '=' && word.started) word.add(c); else endWord(); continue; }
      if (c === '>' || c === '<') {
        if (/^\d$/.test(word.plain || '')) word = new Word();
        endWord();
        const op = /^(>>|>&\d|<&\d|>|<)/.exec(s.slice(this.i, this.i + 3))[0];
        this.i += op.length - 1;
        if (!op.includes('&')) { if (f.into) throw new Unreadable('a redirect to nowhere'); f.into = op === '>>' ? 'add' : op === '>' ? 'write' : 'read'; }
        continue;
      }
      if (c === '(' && !word.started && !this.used(f)) { this.i++; f.stage.group = this.list(')'); continue; }
      if (c === ')' && close) { endWord(); this.endLine(f, ';'); return f.list; }
      if (c === '&' || c === '|') {
        endWord();
        const two = s.slice(this.i, this.i + 2);
        if (two === '&&' || two === '||') { this.i++; this.endLine(f, two); } else if (c === '|') this.endStage(f);
        else this.endLine(f, ';');
        continue;
      }
      if (f.stage.group) throw new Unreadable('a word after a bracket');
      // del/s/q is del /s /q.
      if (c === '/' && word.started && !f.stage.words.length && /^\w+$/.test(word.plain || '')) endWord();
      if (c === '*' || c === '?') word.glob = true;
      word.add(c);
    }
    if (quoted || close) throw new Unreadable('an open quote');
    endWord();
    this.endLine(f, ';');
    return f.list;
  }
}

const READERS = { bash: Bash, powershell: Power, cmd: Cmd };

const read = (text, shell = 'bash') => new READERS[shell](text).list();

module.exports = { Unreadable, OPEN, COMMA, SHUT, read };
