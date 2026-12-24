/* What someone uses Conn for: 'code', 'everyday', or '' when they were never
   asked (settings.startup.use). First-run setup asks, and Settings › Startup
   changes it. It only sets what comes first: where Conn opens, and whether the
   developer tools stand in the open or one menu further in. Nothing is off
   either way, and someone never asked sees everything, as before. */
import { setPage, rememberSpace } from '../shell/page-store.js';
import { setRailFilter } from '../shell/rail-store.js';

export const isEveryday = (settings) => settings?.startup?.use === 'everyday';

// The side panel's views that are for writing code.
export const DEV_KINDS = new Set(['terminal', 'changes', 'worktrees', 'agents']);

// Puts the window where this use starts, and has the next launch open there.
export function startIn(use) {
  const code = use === 'code';
  setRailFilter(code ? 'projects' : 'teammates');
  setPage(code ? null : 'home');
  rememberSpace(code ? 'chats' : 'home');
}
