'use strict';
/* What a file or web call reaches, found out before decide() (modes.js) is
   asked, so that function stays pure: the file outside the chat's own folders
   a read or a write lands on, or the website a fetch goes to that this chat
   has not been let onto yet.

   A path is judged by where it lands. Links are followed, and for a file that
   is not there yet, the links in the folders above it. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const { writePaths, within } = require('../shared/project-guard');

const READS = new Set(['Read', 'NotebookRead']);
const SEARCHES = new Set(['Glob', 'Grep']);
const WRITES = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const UNNAMED = 'a file it did not name';

/* Where an absolute path lands, or null when its links go round in a circle. */
function landsOn(file, hops = 0) {
  if (hops > 40) return null;
  try { return fs.realpathSync.native(file); } catch (e) { if (e.code === 'ELOOP') return null; }
  // A link to something that is not there yet: writing through it makes that.
  try { return landsOn(path.resolve(path.dirname(file), fs.readlinkSync(file)), hops + 1); } catch { /* not a link */ }
  const up = path.dirname(file);
  if (up === file) return file;
  const parent = landsOn(up, hops);
  return parent && path.join(parent, path.basename(file));
}

function absolute(p, cwd) {
  if (/^file:\/\//i.test(p)) { try { return fileURLToPath(p); } catch { return p; } }
  if (/^~(?=$|[\\/])/.test(p)) return path.join(os.homedir(), p.slice(1));
  return path.resolve(cwd, p);
}

/* The folder a glob starts in. One that climbs, or that offers a path of its
   own, after its first wildcard could end up anywhere. */
function globRoot(pattern, base) {
  const at = pattern.search(/[*?[{]/);
  if (at < 0) return absolute(pattern, base);
  if (/(^|[\\/{,])\.\.([\\/},]|$)|[{,][\\/~]/.test(pattern.slice(at))) return path.parse(base).root;
  return absolute(pattern.slice(0, at).replace(/[^\\/]*$/, '') || '.', base);
}

// The files a call names, as absolute paths.
function filesOf(tool, input, cwd) {
  const a = input && typeof input === 'object' ? input : {};
  const named = [...writePaths(a), a.target_file, a.fileName, ...(Array.isArray(a.files) ? a.files.map((f) => f?.movePath) : [])]
    .filter((p) => typeof p === 'string' && p).map((p) => absolute(p, cwd));
  if (tool === 'Glob' && typeof a.pattern === 'string') named.push(globRoot(a.pattern, named[0] || cwd));
  return named;
}

/* The site a fetch goes to, or null for a call that names none because it
   only searches. */
function hostOf(input) {
  const a = input && typeof input === 'object' ? input : {};
  const named = [a.url, a.uri, a.href].find((u) => typeof u === 'string' && u)
    || /\bhttps?:\/\/[^\s"'<>`]+/i.exec(typeof a.title === 'string' ? a.title : '')?.[0];
  if (!named) return typeof a.query === 'string' && a.query ? null : 'a website it did not name';
  try { return new URL(/^[a-z][\w+.-]*:\/\//i.test(named) ? named : `https://${named}`).hostname.toLowerCase(); } catch { return named; }
}

/* The repository `dir` is in, and the main checkout when that is a linked
   worktree. A `.git` file is whatever the folder came with, so the checkout
   it names counts only when that one names this worktree back. Never the home
   folder or one above it. */
function repoFolders(dir) {
  const out = [];
  const home = os.homedir();
  for (let at = path.resolve(dir || '.'); ; at = path.dirname(at)) {
    const dot = path.join(at, '.git');
    let st = null;
    try { st = fs.statSync(dot); } catch { /* not here */ }
    if (st) {
      out.push(at);
      try {
        const git = st.isFile() && /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dot, 'utf8'));
        const gitDir = git && path.resolve(at, git[1].trim());
        if (gitDir && path.basename(path.dirname(gitDir)) === 'worktrees'
          && landsOn(path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'gitdir'), 'utf8').trim())) === landsOn(dot)) {
          out.push(path.resolve(gitDir, '..', '..', '..'));
        }
      } catch { /* an ordinary checkout, or one that is not to be believed */ }
      break;
    }
    if (path.dirname(at) === at) break;
  }
  return out.filter((d) => !within(d, home));
}

/* `folders` gives a chat's own folders as they are now: `write`, where it
   works, and `read()`, others it may look in. `hosts` is the sites the person
   let the chat onto, kept by whoever outlives the session. */
function createReach({ folders = () => ({}), unattended = () => false, hosts = new Set() } = {}) {
  return {
    of(tool, input, cwd) {
      const facts = { unattended: unattended() };
      if (tool === 'WebFetch') {
        const host = hostOf(input);
        return { ...facts, host: host && !hosts.has(host) ? host : null };
      }
      const writing = WRITES.has(tool);
      if (!writing && !READS.has(tool) && !SEARCHES.has(tool)) return facts;
      const files = filesOf(tool, input, cwd);
      if (!files.length) return SEARCHES.has(tool) ? facts : { ...facts, outside: UNNAMED };
      const { write = [], read = () => [] } = folders();
      const real = (list) => list.filter(Boolean).map((d) => landsOn(path.resolve(d))).filter(Boolean);
      const out = (roots) => (file) => { const at = landsOn(file); return !at || !roots.some((r) => within(r, at)); };
      let left = files.filter(out(real([cwd, ...write])));
      if (left.length && !writing) left = left.filter(out(real(read())));
      return left.length ? { ...facts, outside: landsOn(left[0]) || left[0] } : facts;
    },
    letOnto(host) { hosts.add(host); },
  };
}

module.exports = { createReach, landsOn, filesOf, repoFolders };
