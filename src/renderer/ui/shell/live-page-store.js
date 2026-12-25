/* The page each chat's agent is on: the tab it last drove, the step it took
   there and when, off main's activity feed. A teammate's chat draws it while
   the page itself is not on screen (components/teammate-at-work.jsx). */
'use strict';

const pages = new Map(); // chat -> { tab, tool, at }
const listeners = new Set();

window.conn.agent.onActivity(({ tool, tab, actor, t }) => {
  if (!tab || !actor?.chat) return;
  pages.set(actor.chat, { tab, tool, at: t });
  for (const fn of listeners) fn();
});

export const livePage = (chat) => pages.get(chat) || null;

export function subscribeLivePage(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
