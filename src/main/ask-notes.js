'use strict';
/* What an approval card says about its request (shared/explain-ask.js), given
   what only main can look up: what is on disk, the scripts in package.json,
   where git sends commits, and what the agent wrote just before it asked.
   Everything that shows a request hears the same words, since they are put on
   it as it is sent. */
const fs = require('fs');
const path = require('path');
const { explainAsk } = require('../shared/explain-ask');
const { gitDir } = require('./git');

const BEFORE_MAX = 4000;
const FILE_MAX = 1024 * 1024;

// A path on another computer is not looked at: only asking can hang, or sign in there.
const far = (p) => /^(\\\\|\/\/)/.test(p);
function stat(p) {
  if (far(p)) return null;
  try { return fs.statSync(p).isDirectory() ? 'dir' : 'file'; } catch { return null; }
}
function text(file) {
  try { return !far(file) && fs.statSync(file).size < FILE_MAX ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; }
}
function scripts(dir) {
  try { return JSON.parse(text(path.join(dir, 'package.json'))).scripts || null; } catch { return null; }
}
// Where a push goes. A worktree keeps its settings with the main checkout.
function remote(dir, name) {
  const own = gitDir(dir);
  if (!own) return null;
  const shared = text(path.join(own, 'commondir')).trim();
  const config = text(path.join(shared ? path.resolve(own, shared) : own, 'config'));
  const at = config.split(/^\s*\[/m).find((part) => part.startsWith(`remote "${name}"]`));
  return /^\s*pushurl\s*=\s*(.+)$/m.exec(at || '')?.[1].trim() || /^\s*url\s*=\s*(.+)$/m.exec(at || '')?.[1].trim() || null;
}

function createAskNotes({ cwdOf, providerOf, homeOf, platform = process.platform }) {
  // The last thing each agent wrote and has not acted on, by chat and by the
  // call that started it, for a subagent.
  const said = new Map();
  const key = (chat, parent) => `${chat}\n${parent || ''}`;
  const forget = (chat) => { for (const k of said.keys()) if (k.startsWith(`${chat}\n`)) said.delete(k); };

  function hear(chat, m) {
    const at = key(chat, m?.parent_tool_use_id);
    if (m?.type === 'stream_event') {
      const { type, delta, content_block: block } = m.event || {};
      if (type === 'content_block_start' && block?.type === 'text') said.set(at, '');
      else if (type === 'content_block_delta' && typeof delta?.text === 'string') said.set(at, ((said.get(at) || '') + delta.text).slice(-BEFORE_MAX));
    } else if (m?.type === 'assistant' && Array.isArray(m.message?.content)) {
      const t = m.message.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n\n');
      if (t.trim()) said.set(at, t.slice(-BEFORE_MAX));
    // Its results came back, so what it wrote was about the calls before.
    } else if (m?.type === 'user') said.delete(at);
    else if (m?.type === 'result') forget(chat);
  }

  // What is sent, with the words on a request's card added.
  return function noted(channel, payload) {
    const chat = payload?.chat;
    if (channel === 'agent:message') hear(chat, payload.msg);
    else if (channel === 'agent:closed') forget(chat);
    if (channel !== 'agent:permission') return payload;
    const at = key(chat, payload.agent?.toolUseId);
    const explain = explainAsk(payload, {
      cwd: cwdOf(chat), provider: providerOf(chat), home: homeOf(), win: platform === 'win32', stat, scripts, remote, before: said.get(at),
    });
    // Of several requests at once, what it wrote goes with the first.
    said.delete(at);
    return explain ? { ...payload, explain } : payload;
  };
}

module.exports = { createAskNotes };
