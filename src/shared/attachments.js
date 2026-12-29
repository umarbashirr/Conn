'use strict';
// What the composer prepends for an attachment or a mention: a bracketed head
// line, its indented detail lines, and a blank line between blocks. A mention's
// block is for the agent; the person already sees the $ badge they typed.
const HEAD_KIND = {
  'preview element': 'element',
  'preview area': 'element',
  'attached image': 'element',
  'attached file': 'element',
  'attached code': 'code',
  'conn canvas selection': 'frames',
  'conn browser': 'context',
  'conn canvas': 'context',
};
const ATTACHED = new RegExp(`^\\[(${Object.keys(HEAD_KIND).join('|')})\\]([^\\n]*)((?:\\n {2}[^\\n]*)*)\\n\\n`);

const basename = (p) => {
  const parts = p.replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] || p;
};

// The element picker writes the full description across several indented
// lines. The one worth showing is the element itself.
function attachedLabel(head, detail, tail) {
  if (head === 'preview element') {
    const line = /\n {2}element: (.+)/.exec(tail);
    return line ? line[1].replace(/"/g, '') : 'element';
  }
  if (head === 'preview area') {
    const size = /\n {2}area: (\d+x\d+)/.exec(tail);
    return size ? `area ${size[1]}` : 'area';
  }
  if (head === 'conn canvas selection') {
    const names = [...tail.matchAll(/ {2}\((.+)\)$/gm)].map((m) => m[1]);
    return names.length === 1 ? names[0] : `${names.length} frames`;
  }
  return detail.trim() || head;
}

function imageHead(name) {
  return `[attached image] ${name}`;
}

const linesOf = ({ from, to }) => (from === to ? `${from}` : `${from}-${to}`);

/* Lines picked in the editor. The code goes along, for the file on the disk may
   not have it as it is on the screen. It is set in further than the details, so
   that none of it can pass for one. */
function codeBlock({ name, path, from, to, code, unsaved }, note) {
  return [
    `[attached code] ${name} ${linesOf({ from, to })}`,
    path ? `  path: ${path}` : null,
    unsaved ? '  The file has changes that are not saved. This is how the lines are now.' : null,
    note || null,
    ...(code === undefined
      ? ['  Too long to put here. Read those lines before answering.']
      : ['  code:', ...code.split(/\r?\n/).map((line) => `    ${line}`)]),
  ].filter((line) => line !== null).join('\n');
}

function plainText(input) {
  let rest = String(input ?? '');
  const heads = [];
  for (let m; (m = ATTACHED.exec(rest));) {
    rest = rest.slice(m[0].length);
    if (HEAD_KIND[m[1]] === 'context') continue;
    const note = /\n {2}note: ([^\n]+)/.exec(m[3])?.[1];
    heads.push(`[${attachedLabel(m[1], m[2], m[3])}]${note ? ` ${note}` : ''}`);
  }
  return [...heads, rest].filter(Boolean).join('\n');
}

// The files the person attached to a message, by their paths.
function attachedPaths(input) {
  let rest = String(input ?? '');
  const out = [];
  for (let m; (m = ATTACHED.exec(rest));) {
    rest = rest.slice(m[0].length);
    const at = /^attached (image|file|code)$/.test(m[1]) && /\n {2}(?:file|path): ([^\n]+)/.exec(m[3]);
    if (at) out.push(at[1]);
  }
  return out;
}

module.exports = { ATTACHED, HEAD_KIND, attachedLabel, attachedPaths, basename, codeBlock, imageHead, linesOf, plainText };
