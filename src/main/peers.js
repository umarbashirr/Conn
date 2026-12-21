'use strict';
/* The other Conn windows running on this machine, and the agent sessions each
   one is running now. A routine run or a teammate's message asks before it
   resumes a session, so a session live in another window is not resumed here
   a second time (two agents writing one transcript).

   Every window lists itself in the CLI's state (cli/state.js) with its
   bridge's address and token, and answers GET /sessions on that bridge. */
const state = require('../../cli/state');

// How long a window gets to answer before it counts as silent.
const PEER_TIMEOUT_MS = 1500;
const MAX_SESSIONS = 500;
const SESSION = /^[A-Za-z0-9_.:-]{1,200}$/;

// Only session-shaped strings, so one window cannot hand another anything else.
const cleanSessions = (list) => (Array.isArray(list) ? list : [])
  .filter((s) => typeof s === 'string' && SESSION.test(s))
  .slice(0, MAX_SESSIONS);

function createPeers({ windows = state.windows, pid = process.pid } = {}) {
  const others = () => windows().filter((w) => w.pid !== pid);

  return {
    // Every session another window is running, its earlier agents' included,
    // or null when a running window did not answer: then any session may be
    // live there, and the caller must resume none.
    async sessions() {
      const answers = await Promise.all(others().map(async (w) => {
        try {
          const res = await fetch(`${w.url}/sessions`, {
            headers: { 'x-conn-token': w.token },
            signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
          });
          return res.ok ? cleanSessions((await res.json())?.sessions) : null;
        } catch {
          return null;
        }
      }));
      return answers.includes(null) ? null : [...new Set(answers.flat())];
    },
  };
}

module.exports = { createPeers, cleanSessions };
