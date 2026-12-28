'use strict';
/* Letting go of the CLI behind a chat nobody is using.

   The window stops a chat's session when the person leaves the chat idle. A
   chat left while its turn ran, and one that ran without ever being on
   screen (a teammate, a routine, project work, the phone), has nobody to do
   that, so its CLI and every MCP server under it stayed until Conn quit.
   This looks once a minute and stops the ones idle for two. The next message
   resumes the chat, as it does for one the person left.

   Only a CLI that says what it still runs is stopped: Claude names its
   background shells, monitors and agents, and Codex its terminals, and their
   sessions have `working` for it. The ACP agents (Copilot, OpenCode, Cursor,
   Grok) say nothing, so a dev server one started would die unseen, and theirs
   stay until the person leaves the chat or Conn quits.

   `keep(chat)` says a chat has to keep its session: it is on screen, or
   something waits in it. One with work running, or that asked to be woken
   later, says so itself, and one with no session id could not be resumed. */
const IDLE_MS = 2 * 60 * 1000;
const LOOK_MS = 60 * 1000;

function createIdleSessions({ sessions, keep = () => false, stop, idleMs = IDLE_MS, lookMs = LOOK_MS, now = Date.now }) {
  const since = new WeakMap(); // session -> when it was first seen idle
  let timer = null;

  function look() {
    for (const [chat, a] of [...sessions]) {
      if (a.closed || !a.sessionId || a.working !== false || a.wakes || a.pending?.size || keep(chat)) { since.delete(a); continue; }
      if (!since.has(a)) since.set(a, now());
      else if (now() - since.get(a) >= idleMs) stop(chat);
    }
  }

  return {
    look,
    // A message is on its way to this session: its two minutes start over.
    used: (a) => since.delete(a),
    begin: () => { timer ||= setInterval(look, lookMs); timer.unref?.(); },
    stop: () => { clearInterval(timer); timer = null; },
  };
}

module.exports = { createIdleSessions, IDLE_MS, LOOK_MS };
