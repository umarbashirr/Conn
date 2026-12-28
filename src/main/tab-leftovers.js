'use strict';
/* What becomes of a tab once the agent that opened it is done.

   Only tabs an agent opened are ever tidied. One the person opened, typed or
   clicked in, steered from the toolbar or took control of is theirs, and so
   is the one in front of them. The page an agent is on when its turn ends is
   what it leaves behind, so that stays too.

   A subagent's tabs go with the subagent. The main thread's other tabs keep
   their place in the strip but give their page back, and are closed at the
   end of a later turn if nobody went near them in between.

   Plain facts in, one word out, so it runs under plain node. */

/**
 * @param {{
 *   by: string | null,    who opened it: null for the person, 'main', or a subagent's task id
 *   ended: boolean,       that subagent has finished
 *   person: boolean,      the person used the page
 *   front: boolean,       on screen, or what its chat's panel comes back to
 *   driven: boolean,      an agent is still on it
 *   occupied: boolean,    recording, downloading, or with a sign-in window or DevTools open
 *   forgotten: boolean,   asleep, and unused since a turn ended a good while ago
 * }} tab
 * @returns {'keep' | 'sleep' | 'close'}
 */
function fateOf(tab) {
  if (!tab.by || tab.person || tab.front || tab.driven || tab.occupied) return 'keep';
  if (tab.by !== 'main' && tab.ended) return 'close';
  return tab.forgotten ? 'close' : 'sleep';
}

module.exports = { fateOf };
